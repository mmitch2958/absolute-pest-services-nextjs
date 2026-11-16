/**
 * Offline sync engine (STE-540 P9).
 *
 * Takes queued job logs and sends them to `POST /api/field/sync` in batches.
 * The server answers per entry (`created`, `duplicate`, `failed`), so one bad
 * record never blocks the rest of the queue.
 *
 * The store and the HTTP call are injected for two reasons: the same code
 * runs against IndexedDB in the browser, and the tests run it against a fake
 * store with no DOM.
 */

import {
  MAX_SYNC_BATCH,
  isDueForSync,
  type QueuedJobLog,
} from './offline-queue';

export interface SyncStore {
  /** Queued records whose retry delay has passed, oldest first. */
  listDue(nowMs: number, limit: number): Promise<QueuedJobLog[]>;
  /** Every record still stored, including ones waiting out a retry delay. */
  count(): Promise<number>;
  remove(localId: string): Promise<void>;
  markFailed(localId: string, error: string, nowIso: string): Promise<void>;
  /**
   * Called before the record is removed, with the office id. The photo queue
   * uses it to learn which saved job log its photos belong to.
   */
  onSaved?(localId: string, serverId: number | null): Promise<void>;
}

export interface SyncResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export type SyncFetch = (url: string, init: {
  method: 'POST';
  headers: Record<string, string>;
  body: string;
}) => Promise<SyncResponse>;

export interface SyncSummary {
  attempted: number;
  created: number;
  duplicate: number;
  failed: number;
  /** Entries still queued after this run (including those that failed). */
  remaining: number;
  errors: string[];
}

interface ServerResult {
  localId: string;
  status: 'created' | 'duplicate' | 'failed';
  id?: number | null;
  message?: string | null;
}

function emptySummary(): SyncSummary {
  return { attempted: 0, created: 0, duplicate: 0, failed: 0, remaining: 0, errors: [] };
}

function readResults(payload: unknown): ServerResult[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const values = (payload as { results?: unknown }).results;
  if (!Array.isArray(values)) return null;
  const parsed: ServerResult[] = [];
  for (const raw of values) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    const localId = typeof entry.localId === 'string' ? entry.localId : null;
    const status = entry.status;
    if (!localId) continue;
    if (status !== 'created' && status !== 'duplicate' && status !== 'failed') continue;
    parsed.push({
      localId,
      status,
      id: typeof entry.id === 'number' ? entry.id : null,
      message: typeof entry.message === 'string' ? entry.message : null,
    });
  }
  return parsed;
}

/**
 * Drain the queue. Returns after at most `maxRounds` batches, so a permanently
 * failing record cannot loop forever. Anything still queued stays queued and
 * is retried on the next online event or manual sync.
 */
export async function syncQueuedJobLogs(options: {
  store: SyncStore;
  fetchImpl: SyncFetch;
  url?: string;
  nowMs?: number;
  batchSize?: number;
  maxRounds?: number;
}): Promise<SyncSummary> {
  const {
    store,
    fetchImpl,
    url = '/api/field/sync',
    nowMs = Date.now(),
    batchSize = MAX_SYNC_BATCH,
  } = options;
  const maxRounds = options.maxRounds ?? 5;
  const summary = emptySummary();

  for (let round = 0; round < maxRounds; round += 1) {
    const limit = Math.max(1, Math.min(batchSize, MAX_SYNC_BATCH));
    const due = (await store.listDue(nowMs, limit)).filter((record) =>
      isDueForSync(record, nowMs),
    );
    if (due.length === 0) break;

    const batch = due.slice(0, limit);
    let response: SyncResponse;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          entries: batch.map((record) => ({
            localId: record.localId,
            clientCreatedAt: record.createdAt,
            payload: record.payload,
          })),
        }),
      });
    } catch {
      for (const record of batch) {
        summary.attempted += 1;
        summary.failed += 1;
        summary.errors.push('No connection to the office. The job log stays on this device.');
        await store.markFailed(record.localId, 'network_unavailable', new Date(nowMs).toISOString());
      }
      break;
    }

    if (!response.ok) {
      const message = `Sync was refused (HTTP ${response.status}).`;
      for (const record of batch) {
        summary.attempted += 1;
        summary.failed += 1;
        summary.errors.push(message);
        await store.markFailed(record.localId, `http_${response.status}`, new Date(nowMs).toISOString());
      }
      break;
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
    const results = readResults(payload);
    if (!results) {
      const message = 'The office sent an unreadable sync answer.';
      for (const record of batch) {
        summary.attempted += 1;
        summary.failed += 1;
        summary.errors.push(message);
        await store.markFailed(record.localId, 'invalid_response', new Date(nowMs).toISOString());
      }
      break;
    }

    const byLocalId = new Map(results.map((result) => [result.localId, result]));
    let progressed = 0;

    for (const record of batch) {
      summary.attempted += 1;
      const result = byLocalId.get(record.localId);

      if (!result) {
        summary.failed += 1;
        summary.errors.push('No answer for one job log, so it stays on this device.');
        await store.markFailed(record.localId, 'missing_result', new Date(nowMs).toISOString());
        continue;
      }

      if (result.status === 'created' || result.status === 'duplicate') {
        if (result.status === 'created') summary.created += 1;
        else summary.duplicate += 1;
        progressed += 1;
        if (store.onSaved) {
          try {
            await store.onSaved(record.localId, result.id ?? null);
          } catch {
            // A photo link failure must not turn a saved job log into a failure.
          }
        }
        await store.remove(record.localId);
        continue;
      }

      summary.failed += 1;
      summary.errors.push(result.message || 'The office refused one job log.');
      await store.markFailed(
        record.localId,
        result.message || 'rejected',
        new Date(nowMs).toISOString(),
      );
    }

    if (progressed === 0) break;
  }

  summary.errors = Array.from(new Set(summary.errors));
  try {
    summary.remaining = await store.count();
  } catch {
    summary.remaining = summary.failed;
  }
  return summary;
}
