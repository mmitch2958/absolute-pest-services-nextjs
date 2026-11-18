import { NextRequest, NextResponse } from 'next/server';
import { getFieldSession } from '@/lib/field-session';
import { sql } from '@/lib/db';
import { resolveClientForJobLog } from '@/lib/job-log-client';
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
      const localIds = prepared.map((entry) => entry.localId);
      const existingRows = (await sql`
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
          const clientId = await resolveClientForJobLog({
            clientId: entry.payload.clientId,
            customerName: entry.payload.customerName,
            siteAddress: entry.payload.siteAddress,
            newCustomerAddress: entry.payload.newCustomerAddress,
            propertyType: entry.payload.propertyType,
          });

          const materials = entry.payload.materials
            ? JSON.stringify(entry.payload.materials)
            : null;
          const flagged = needsAdminReview(entry.clientCreatedAt, nowMs);
          const clientIdValue = clientId == null ? '' : String(clientId);
          const serviceRateIdValue =
            entry.payload.serviceRateId == null ? '' : String(entry.payload.serviceRateId);
          const siteAddressValue = entry.payload.siteAddress ?? '';
          const materialsValue = materials ?? '';

          // Blank optional values must become typed SQL NULLs, not empty
          // strings that PostgreSQL rejects for integer and JSON columns.
          // The NOT EXISTS guard makes a repeated sync (two tabs, a retry the
          // server already handled, or a second device with the same id) a
          // duplicate instead of a second row. A unique index on
          // (employee_id, local_id) would make this airtight; that needs a
          // migration and Mike's approval, so it is listed as a gap.
          stage = 'insert-job-log';
          const [created] = (await sql`
            INSERT INTO job_logs (
              employee_id, customer_name, client_id, site_location, site_address,
              serviced_area, work_performed, job_date, status, service_rate_id,
              amount, materials, local_id, client_created_at, server_received_at,
              needs_admin_review, created_at
            )
            SELECT
              ${session.employeeId}, ${entry.payload.customerName},
              NULLIF(${clientIdValue}, '')::integer,
              ${entry.payload.siteLocation}, NULLIF(${siteAddressValue}, ''),
              ${entry.payload.servicedArea}, ${entry.payload.workPerformed},
              ${jobDateToIso(entry.payload.jobDate)}::timestamptz, 'completed',
              NULLIF(${serviceRateIdValue}, '')::integer, ${entry.payload.amount},
              NULLIF(${materialsValue}, '')::jsonb,
              ${entry.localId}, ${entry.clientCreatedAt}::timestamptz, NOW(),
              ${flagged}, NOW()
            WHERE NOT EXISTS (
              SELECT 1 FROM job_logs
              WHERE employee_id = ${session.employeeId} AND local_id = ${entry.localId}
            )
            RETURNING id
          `) as Array<{ id: number }>;

          if (!created) {
            const [existingRow] = (await sql`
              SELECT id FROM job_logs
              WHERE employee_id = ${session.employeeId} AND local_id = ${entry.localId}
              LIMIT 1
            `) as Array<{ id: number }>;
            results.push({
              localId: entry.localId,
              status: 'duplicate',
              id: existingRow?.id ?? null,
            });
            continue;
          }

          results.push({ localId: entry.localId, status: 'created', id: created.id });
          existing.set(entry.localId, created.id);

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
