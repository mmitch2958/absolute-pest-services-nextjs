/**
 * Browser wiring for the offline queue (STE-540 P9).
 *
 * The page imports this file; tests import `offline-queue.ts` and
 * `offline-sync.ts` directly so no browser API is needed.
 */

import {
  createQueueRecord,
  validateJobLogDraft,
  type JobLogDraft,
  type QueuedJobLog,
} from './offline-queue';
import {
  attachPhotosToJobLog,
  countQueuedJobLogs,
  enqueueJobLog,
  listDueJobLogs,
  markJobLogFailed,
  removeJobLog,
} from './offline-store';
import { syncQueuedJobLogs, type SyncSummary } from './offline-sync';

export class OfflineQueueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'OfflineQueueError';
  }
}

export function isOfflineMode(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function createLocalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback for older browsers; still unique enough per device and within
  // the 8-64 character rule the server enforces.
  const random = Math.random().toString(36).slice(2, 10);
  return `loc-${Date.now().toString(36)}-${random}`;
}

/** Validate, then save one job log on this device. Throws on invalid input. */
export async function queueJobLogDraft(
  draft: JobLogDraft,
  employeeId: number | null,
): Promise<QueuedJobLog> {
  const validation = validateJobLogDraft(draft);
  if (!validation.ok) {
    throw new OfflineQueueError(validation.issue.message);
  }
  const record = createQueueRecord(
    createLocalId(),
    validation.value,
    new Date().toISOString(),
    employeeId,
  );
  return enqueueJobLog(record);
}

export async function pendingJobLogCount(employeeId: number | null): Promise<number> {
  if (employeeId === null) return 0;
  try {
    return await countQueuedJobLogs(employeeId);
  } catch {
    return 0;
  }
}

/**
 * Send everything that is due for the signed-in technician. Safe to call from
 * a button or an `online` event.
 */
export async function syncPendingJobLogs(employeeId: number | null): Promise<SyncSummary> {
  const scope = employeeId === null ? undefined : employeeId;
  return syncQueuedJobLogs({
    store: {
      listDue: (nowMs, limit) => listDueJobLogs(nowMs, limit, scope),
      count: () => countQueuedJobLogs(scope),
      remove: removeJobLog,
      markFailed: markJobLogFailed,
      // Photos waiting on this log learn the office id before the log record
      // is removed, so the photo pass can upload them right after.
      onSaved: async (localId, serverId) => {
        if (serverId) await attachPhotosToJobLog(localId, serverId);
      },
    },
    fetchImpl: (url, init) => fetch(url, init),
  });
}
