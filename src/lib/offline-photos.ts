/**
 * Offline photo queue rules (STE-540 P10).
 *
 * Pure module: no IndexedDB, no DOM, no clock reads unless `nowMs` is passed.
 * The browser store keeps the blob; everything here is metadata and status.
 *
 * The queue is separate from the job-log queue on purpose. A job log is
 * removed from the queue as soon as the office accepts it, but its photos may
 * still be waiting for the connection, so they need their own records and
 * their own retry state.
 *
 * Unit tested in `scripts/offline-photos.test.ts`.
 */

import {
  MAX_PHOTOS_PER_LOG,
  MAX_PHOTO_BYTES,
  normalizeCaption,
  photoExtension,
  validatePhotoFile,
} from './photo-rules';

export const PHOTO_RETRY_BASE_DELAY_MS = 5_000;
export const PHOTO_RETRY_MAX_DELAY_MS = 5 * 60 * 1000;

/** Photos sent in one drain pass, so a slow connection is not held open. */
export const MAX_PHOTO_BATCH = 5;

export type QueuedPhotoStatus = 'pending' | 'failed' | 'uploaded';

export interface QueuedPhoto {
  localId: string;
  /** The job log's device id. Links the photo to the log before it is saved. */
  jobLocalId: string;
  /** Set once the office has accepted the job log. Upload waits for this. */
  serverJobLogId: number | null;
  employeeId: number | null;
  mimeType: string;
  extension: string;
  size: number;
  caption: string | null;
  createdAt: string;
  status: QueuedPhotoStatus;
  attempts: number;
  lastAttemptAt: string | null;
  lastError: string | null;
  /** Final `/api/job-photos/...` path, set after a successful upload. */
  url: string | null;
}

export interface PhotoDraft {
  localId: string;
  mimeType: string;
  size: number;
  caption?: unknown;
}

export type PhotoDraftResult =
  | { ok: true; photo: QueuedPhoto }
  | { ok: false; field: string; message: string };

/**
 * Validate one selected photo and build its queue record. `existingCount` is
 * the number of photos already chosen for this job log (queued or uploaded).
 */
export function createPhotoRecord(options: {
  localId: string;
  jobLocalId: string;
  employeeId: number | null;
  draft: PhotoDraft;
  existingCount: number;
  createdAt: string;
  serverJobLogId?: number | null;
}): PhotoDraftResult {
  const { localId, jobLocalId, employeeId, draft } = options;

  if (!/^[A-Za-z0-9_-]{8,64}$/.test(localId)) {
    return { ok: false, field: 'photo', message: 'The photo identifier is not valid.' };
  }
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(jobLocalId)) {
    return { ok: false, field: 'photo', message: 'The job log identifier is not valid.' };
  }
  if (options.existingCount >= MAX_PHOTOS_PER_LOG) {
    return {
      ok: false,
      field: 'photo',
      message: `A job log can hold at most ${MAX_PHOTOS_PER_LOG} photos.`,
    };
  }

  const fileCheck = validatePhotoFile({ type: draft.mimeType, size: draft.size });
  if (!fileCheck.ok) {
    return { ok: false, field: 'photo', message: fileCheck.issue.message };
  }

  const servedLogId = options.serverJobLogId ?? null;
  if (servedLogId !== null && (!Number.isInteger(servedLogId) || servedLogId <= 0)) {
    return { ok: false, field: 'photo', message: 'The saved job log is not valid.' };
  }

  return {
    ok: true,
    photo: {
      localId,
      jobLocalId,
      serverJobLogId: servedLogId,
      employeeId,
      mimeType: fileCheck.mimeType,
      extension: fileCheck.extension,
      size: fileCheck.size,
      caption: normalizeCaption(draft.caption),
      createdAt: options.createdAt,
      status: 'pending',
      attempts: 0,
      lastAttemptAt: null,
      lastError: null,
      url: null,
    },
  };
}

export function photoRetryDelayMs(attempts: number): number {
  if (!Number.isFinite(attempts) || attempts <= 0) return 0;
  const delay = PHOTO_RETRY_BASE_DELAY_MS * 2 ** (Math.min(attempts, 10) - 1);
  return Math.min(delay, PHOTO_RETRY_MAX_DELAY_MS);
}

/** A photo can be sent only after the job log exists at the office. */
export function isPhotoReady(photo: QueuedPhoto): boolean {
  return photo.status !== 'uploaded' && typeof photo.serverJobLogId === 'number' && photo.serverJobLogId > 0;
}

export function isPhotoDue(photo: QueuedPhoto, nowMs: number): boolean {
  if (!isPhotoReady(photo)) return false;
  if (!photo.lastAttemptAt) return true;
  const last = Date.parse(photo.lastAttemptAt);
  if (!Number.isFinite(last)) return true;
  return nowMs - last >= photoRetryDelayMs(photo.attempts);
}

/** Photos written by another technician stay on a shared tablet. */
export function isPhotoOwnedBy(photo: QueuedPhoto, employeeId: number | null): boolean {
  if (employeeId === null) return photo.employeeId === null || photo.employeeId === undefined;
  return photo.employeeId === employeeId;
}

/**
 * When the office accepts a job log, every photo waiting on that log learns
 * the server id. Nothing else about the photo changes.
 */
export function attachServerJobLogId(
  photos: QueuedPhoto[],
  jobLocalId: string,
  serverJobLogId: number,
): QueuedPhoto[] {
  if (!Number.isInteger(serverJobLogId) || serverJobLogId <= 0) return photos;
  return photos.map((photo) =>
    photo.jobLocalId === jobLocalId && photo.serverJobLogId === null
      ? { ...photo, serverJobLogId }
      : photo,
  );
}

export interface PhotoQueueSummary {
  waitingForLog: number;
  ready: number;
  failed: number;
  uploaded: number;
  total: number;
}

export function summarizePhotoQueue(photos: QueuedPhoto[]): PhotoQueueSummary {
  const summary: PhotoQueueSummary = {
    waitingForLog: 0,
    ready: 0,
    failed: 0,
    uploaded: 0,
    total: photos.length,
  };
  for (const photo of photos) {
    if (photo.status === 'uploaded') {
      summary.uploaded += 1;
      continue;
    }
    if (photo.status === 'failed') summary.failed += 1;
    if (isPhotoReady(photo)) summary.ready += 1;
    else summary.waitingForLog += 1;
  }
  return summary;
}

/** Files above the cap are refused before they reach storage on the device. */
export function photoTooLarge(size: number): boolean {
  return !Number.isFinite(size) || size > MAX_PHOTO_BYTES;
}

/** Keeps the newest `limit` photos and reports how many were dropped. */
export function trimPhotoSelection<T>(photos: T[], limit: number = MAX_PHOTOS_PER_LOG): { kept: T[]; dropped: number } {
  if (photos.length <= limit) return { kept: photos, dropped: 0 };
  return { kept: photos.slice(0, limit), dropped: photos.length - limit };
}

/** True when the file type is one the server accepts. */
export function isAcceptedPhotoType(mimeType: unknown): boolean {
  return photoExtension(mimeType) !== null;
}
