/**
 * Offline photo sync engine (STE-540 P10).
 *
 * Drains the photo queue after the job logs themselves have reached the
 * office. One photo failing never blocks the others: each record keeps its own
 * attempt count and error text, and stays on the device for a later run.
 *
 * The store and the upload function are injected so the same code runs in the
 * browser against IndexedDB and in tests against a fake store.
 */

import { MAX_PHOTO_BATCH, isPhotoDue, type QueuedPhoto } from './offline-photos';

export interface PhotoSyncStore {
  /** Photos whose log is saved and whose retry delay has passed, oldest first. */
  listDue(nowMs: number, limit: number): Promise<QueuedPhoto[]>;
  /** Every photo still stored, including ones waiting for a log or a retry. */
  count(): Promise<number>;
  markUploaded(localId: string, url: string, nowIso: string): Promise<void>;
  /** Removes the record (and its blob) once the office has the photo. */
  remove(localId: string): Promise<void>;
  markFailed(localId: string, error: string, nowIso: string): Promise<void>;
}

export type PhotoUploadOutcome =
  | { ok: true; url: string }
  | { ok: false; message: string; retryable: boolean };

export type PhotoUploader = (photo: QueuedPhoto) => Promise<PhotoUploadOutcome>;

export interface PhotoSyncSummary {
  attempted: number;
  uploaded: number;
  failed: number;
  /** Photos still stored after this run. */
  remaining: number;
  errors: string[];
}

function emptySummary(): PhotoSyncSummary {
  return { attempted: 0, uploaded: 0, failed: 0, remaining: 0, errors: [] };
}

/**
 * Send what can be sent. Stops when a round makes no progress, so a server
 * that rejects everything cannot hold the device in a loop.
 */
export async function syncQueuedPhotos(options: {
  store: PhotoSyncStore;
  upload: PhotoUploader;
  nowMs?: number;
  batchSize?: number;
  maxRounds?: number;
}): Promise<PhotoSyncSummary> {
  const { store, upload, nowMs = Date.now() } = options;
  const batchSize = Math.max(1, Math.min(options.batchSize ?? MAX_PHOTO_BATCH, MAX_PHOTO_BATCH));
  const maxRounds = options.maxRounds ?? 3;
  const summary = emptySummary();
  const doNotRetry = new Set<string>();

  for (let round = 0; round < maxRounds; round += 1) {
    let due: QueuedPhoto[];
    try {
      due = (await store.listDue(nowMs, batchSize)).filter(
        (photo) => isPhotoDue(photo, nowMs) && !doNotRetry.has(photo.localId),
      );
    } catch {
      summary.errors.push('The photos on this device could not be read.');
      break;
    }
    if (due.length === 0) break;

    let progressed = 0;
    for (const photo of due.slice(0, batchSize)) {
      summary.attempted += 1;
      let outcome: PhotoUploadOutcome;
      try {
        outcome = await upload(photo);
      } catch {
        outcome = {
          ok: false,
          message: 'No connection to the office. The photo stays on this device.',
          retryable: true,
        };
      }

      if (outcome.ok) {
        summary.uploaded += 1;
        progressed += 1;
        await store.markUploaded(photo.localId, outcome.url, new Date(nowMs).toISOString());
        await store.remove(photo.localId);
        continue;
      }

      summary.failed += 1;
      summary.errors.push(outcome.message);
      await store.markFailed(photo.localId, outcome.message, new Date(nowMs).toISOString());
      if (!outcome.retryable) doNotRetry.add(photo.localId);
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
