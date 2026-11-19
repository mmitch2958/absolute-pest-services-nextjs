import { NextRequest, NextResponse } from 'next/server';
import { getFieldSession } from '@/lib/field-session';
import { sql } from '@/lib/db';
import { resolveClientForJobLog, type QueryTag } from '@/lib/job-log-client';
import { saveOfflineJobLog } from '@/lib/offline-sync-persistence';
import { sendJobLogNotification } from '@/lib/email';
import { sendJobLogSMS } from '@/lib/sms';
import {
  MAX_SYNC_BATCH,
  isValidLocalId,
  jobDateToIso,
  needsAdminReview,
  parseClientTimestamp,
  validateJobLogDraft,
  type NormalizedJobLog,
} from '@/lib/offline-queue';

interface PreparedEntry {
  localId: string;
  clientCreatedAt: string;
  payload: NormalizedJobLog;
}

type EntryStatus = 'created' | 'duplicate' | 'failed';

interface EntryResult {
  localId: string;
  status: EntryStatus;
  id?: number | null;
  message?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export async function POST(request: NextRequest) {
  try {
    const session = await getFieldSession();
    if (!session.employeeId) {
      return NextResponse.json({ success: false, message: 'Unauthorized' }, { status: 401 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { success: false, message: 'The sync request body is not valid JSON.' },
        { status: 400 },
      );
    }

    const entries = (body as { entries?: unknown })?.entries;
    if (!Array.isArray(entries)) {
      return NextResponse.json(
        { success: false, message: 'The sync request must contain an entries array.' },
        { status: 400 },
      );
    }
    if (entries.length === 0) {
      return NextResponse.json(
        { success: false, message: 'There are no job logs to sync.' },
        { status: 400 },
      );
    }
    if (entries.length > MAX_SYNC_BATCH) {
      return NextResponse.json(
        { success: false, message: `Send at most ${MAX_SYNC_BATCH} job logs at a time.` },
        { status: 400 },
      );
    }

    const nowMs = Date.now();
    const results: EntryResult[] = [];
    const prepared: PreparedEntry[] = [];

    for (const raw of entries) {
      const entry = (raw ?? {}) as Record<string, unknown>;
      const localId = typeof entry.localId === 'string' ? entry.localId : '';

      if (!isValidLocalId(localId)) {
        results.push({
          localId,
          status: 'failed',
          message: 'The job log identifier is not valid, so it cannot be matched.',
        });
        continue;
      }

      const clientCreatedAt = parseClientTimestamp(entry.clientCreatedAt);
      if (!clientCreatedAt) {
        results.push({
          localId,
          status: 'failed',
          message: 'The device time on this job log is not valid.',
        });
        continue;
      }

      const validation = validateJobLogDraft(entry.payload);
      if (!validation.ok) {
        results.push({ localId, status: 'failed', message: validation.issue.message });
        continue;
      }

      prepared.push({ localId, clientCreatedAt, payload: validation.value });
    }

    if (prepared.length > 0) {
      const query = sql as QueryTag;
      const localIds = prepared.map((entry) => entry.localId);
      const existingRows = (await query`
        SELECT id, local_id FROM job_logs
        WHERE employee_id = ${session.employeeId}
          AND local_id = ANY(${localIds}::text[])
      `) as Array<{ id: number; local_id: string }>;
      const existing = new Map(existingRows.map((row) => [row.local_id, row.id]));

      for (const entry of prepared) {
        const alreadySaved = existing.get(entry.localId);
        if (alreadySaved) {
          results.push({ localId: entry.localId, status: 'duplicate', id: alreadySaved });
          continue;
        }

        let stage = 'resolve-client';
        try {
          const clientId = await resolveClientForJobLog(query, {
            clientId: entry.payload.clientId,
            customerName: entry.payload.customerName,
            siteAddress: entry.payload.siteAddress,
            newCustomerAddress: entry.payload.newCustomerAddress,
            propertyType: entry.payload.propertyType,
          });

          const flagged = needsAdminReview(entry.clientCreatedAt, nowMs);
          stage = 'insert-job-log';
          const saved = await saveOfflineJobLog(
            query,
            session.employeeId!,
            entry.localId,
            clientId,
            { ...entry.payload, jobDate: jobDateToIso(entry.payload.jobDate) },
            entry.clientCreatedAt,
            flagged,
          );

          if (saved.status === 'duplicate') {
            results.push({
              localId: entry.localId,
              status: 'duplicate',
              id: saved.id,
            });
            continue;
          }

          results.push({ localId: entry.localId, status: 'created', id: saved.id });
          existing.set(entry.localId, saved.id);

          // Same office notifications as the live field endpoint, so a job
          // logged offline is not silent. Fire and forget: a mail or SMS
          // failure must not turn a saved job log into a failed sync.
          const employeeName = session.employeeName ?? 'Technician';
          stage = 'schedule-notifications';
          sendJobLogNotification({
            employeeName,
            customerName: entry.payload.customerName,
            siteLocation: entry.payload.siteLocation,
            siteAddress: entry.payload.siteAddress,
            servicedArea: entry.payload.servicedArea,
            workPerformed: entry.payload.workPerformed,
            jobDate: entry.payload.jobDate,
            amount: entry.payload.amount,
          }).catch((error) => console.error('[field/sync] Email notification failed:', error));

          sendJobLogSMS({
            employeeName,
            customerName: entry.payload.customerName,
            siteLocation: entry.payload.siteLocation,
            jobDate: entry.payload.jobDate,
          }).catch((error) => console.error('[field/sync] SMS notification failed:', error));
        } catch (error) {
          console.error('[field/sync] Entry processing error:', stage, errorMessage(error));
          results.push({
            localId: entry.localId,
            status: 'failed',
            message: 'The office could not save this job log. It stays on this device.',
          });
        }
      }
    }

    return NextResponse.json({
      success: true,
      serverTime: new Date(nowMs).toISOString(),
      results,
    });
  } catch (error) {
    console.error('[field/sync] POST error:', errorMessage(error));
    return NextResponse.json({ success: false, message: 'Internal server error' }, { status: 500 });
  }
}
