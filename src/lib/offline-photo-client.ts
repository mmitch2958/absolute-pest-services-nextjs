/**
 * Browser wiring for job-log photos (STE-540 P10).
 *
 * Compresses a selected photo, keeps the queue in IndexedDB, and uploads it
 * once the job log has an office id. Tests import the pure modules
 * (`photo-rules.ts`, `offline-photos.ts`, `offline-photo-sync.ts`) directly so
 * no browser API is needed.
 */

import { MAX_PHOTO_BYTES, MAX_PHOTOS_PER_LOG, photoExtension, photoLimitMessage } from './photo-rules';
import {
  createPhotoRecord,
  type QueuedPhoto,
} from './offline-photos';
import {
  attachPhotosToJobLog,
  countQueuedPhotos,
  enqueuePhoto,
  listDuePhotos,
  markPhotoFailed,
  listStoredPhotos,
  markPhotoUploaded,
  removePhoto,
  type StoredPhoto,
} from './offline-store';
import { syncQueuedPhotos, type PhotoSyncSummary } from './offline-photo-sync';

/** Long edge kept on the device; large enough for a report, small enough for a phone. */
export const PHOTO_MAX_EDGE_PX = 1600;
export const PHOTO_JPEG_QUALITY = 0.82;

export function createPhotoLocalId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const random = Math.random().toString(36).slice(2, 12);
  return `pho-${Date.now().toString(36)}-${random}`;
}

/**
 * Shrink a phone photo before it is stored. Canvas is not available in every
 * browser (or in a very old WebView), so a failure returns the original file
 * and the 5 MB limit decides.
 */
export async function compressPhoto(file: File): Promise<Blob> {
  if (typeof document === 'undefined' || typeof URL === 'undefined' || typeof Image === 'undefined') {
    return file;
  }

  return new Promise<Blob>((resolve) => {
    const image = new Image();
    const objectUrl = URL.createObjectURL(file);
    let settled = false;

    function finish(blob: Blob) {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objectUrl);
      resolve(blob);
    }

    image.onload = () => {
      try {
        const longest = Math.max(image.width, image.height);
        const scale = longest > PHOTO_MAX_EDGE_PX ? PHOTO_MAX_EDGE_PX / longest : 1;
        const width = Math.max(1, Math.round(image.width * scale));
        const height = Math.max(1, Math.round(image.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) {
          finish(file);
          return;
        }
        context.drawImage(image, 0, 0, width, height);
        canvas.toBlob(
          (blob) => finish(blob && blob.size > 0 ? blob : file),
          'image/jpeg',
          PHOTO_JPEG_QUALITY,
        );
      } catch {
        finish(file);
      }
    };
    image.onerror = () => finish(file);
    image.src = objectUrl;
  });
}

export interface QueuePhotoResult {
  queued: StoredPhoto[];
  errors: string[];
}

/** One selected photo with its optional caption. */
export interface PhotoSelection {
  file: File;
  caption?: string;
}

/**
 * Validate and store the photos chosen for a job log that is being saved on
 * this device. Photos beyond the limit are refused with a message rather than
 * silently dropped.
 */
export async function queuePhotoFiles(options: {
  jobLocalId: string;
  employeeId: number | null;
  photos: PhotoSelection[];
  existingCount?: number;
  serverJobLogId?: number | null;
}): Promise<QueuePhotoResult> {
  const { jobLocalId, employeeId, photos } = options;
  const result: QueuePhotoResult = { queued: [], errors: [] };
  let count = options.existingCount ?? 0;

  for (const selection of photos) {
    const file = selection.file;
    const localId = createPhotoLocalId();
    const compressed = await compressPhoto(file);
    if (compressed.size > MAX_PHOTO_BYTES) {
      result.errors.push('One photo is larger than 5 MB after compression, so it was not saved.');
      continue;
    }

    const draft = {
      localId,
      mimeType: compressed.type || file.type || 'image/jpeg',
      size: compressed.size,
      caption: selection.caption ?? null,
    };
    const created = createPhotoRecord({
      localId,
      jobLocalId,
      employeeId,
      draft,
      existingCount: count,
      createdAt: new Date().toISOString(),
      serverJobLogId: options.serverJobLogId ?? null,
    });

    if (!created.ok) {
      result.errors.push(created.message);
      continue;
    }

    try {
      const stored = await enqueuePhoto({ ...created.photo, blob: compressed });
      result.queued.push(stored);
      count += 1;
    } catch {
      result.errors.push('A photo could not be stored on this device.');
    }
  }

  return result;
}

export async function pendingPhotoCount(employeeId: number | null): Promise<number> {
  if (employeeId === null) return 0;
  try {
    return await countQueuedPhotos(employeeId);
  } catch {
    return 0;
  }
}

export async function linkPhotosToJobLog(
  jobLocalId: string,
  serverJobLogId: number,
): Promise<number> {
  try {
    return await attachPhotosToJobLog(jobLocalId, serverJobLogId);
  } catch {
    return 0;
  }
}

/** One multipart request for one photo. */
async function postPhoto(
  serverJobLogId: number,
  localId: string,
  blob: Blob,
  extension: string,
  caption: string | null,
): Promise<{ ok: true; url: string } | { ok: false; message: string; retryable: boolean }> {
  const form = new FormData();
  form.append('file', blob, `${localId}.${extension}`);
  form.append('localId', localId);
  if (caption) form.append('caption', caption);

  let response: Response;
  try {
    response = await fetch(`/api/field/job-logs/${serverJobLogId}/photos`, {
      method: 'POST',
      body: form,
    });
  } catch {
    return { ok: false, message: 'No connection to the office.', retryable: true };
  }

  let payload: { success?: boolean; message?: string; photo?: { url?: string } } | null = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }

  const savedUrl = payload?.photo?.url;
  if (response.ok && payload?.success && typeof savedUrl === 'string' && savedUrl.length > 0) {
    return { ok: true, url: savedUrl };
  }
  if (response.ok && payload?.success) {
    return { ok: false, message: 'The office did not return the photo location.', retryable: true };
  }

  const message = payload?.message || `The office refused the photo (HTTP ${response.status}).`;
  const permanent = response.status === 400 || response.status === 422 || response.status === 404;
  return { ok: false, message, retryable: !permanent };
}

/** Upload one photo that is already stored on this device. */
async function uploadStoredPhoto(photo: QueuedPhoto): Promise<
  { ok: true; url: string } | { ok: false; message: string; retryable: boolean }
> {
  if (!photo.serverJobLogId) {
    return { ok: false, message: 'The job log is not saved yet.', retryable: true };
  }
  if (typeof indexedDB === 'undefined') {
    return { ok: false, message: 'This device cannot read the photo queue.', retryable: false };
  }

  // The blob is not part of the pure record type; it lives on the stored row.
  const records = await listStoredPhotos();
  const stored = records.find((record) => record.localId === photo.localId);
  if (!stored) {
    return { ok: false, message: 'The photo is no longer on this device.', retryable: false };
  }

  return postPhoto(photo.serverJobLogId, photo.localId, stored.blob, photo.extension, photo.caption);
}

/** Upload everything that is due for the signed-in technician. */
export async function syncPendingPhotos(employeeId: number | null): Promise<PhotoSyncSummary> {
  const scope = employeeId === null ? undefined : employeeId;
  return syncQueuedPhotos({
    store: {
      listDue: (nowMs, limit) => listDuePhotos(nowMs, limit, scope),
      count: () => countQueuedPhotos(scope),
      markUploaded: markPhotoUploaded,
      remove: removePhoto,
      markFailed: markPhotoFailed,
    },
    upload: uploadStoredPhoto,
  });
}

/**
 * A job log that was saved straight to the office: send its photos right away.
 * Only a photo that could not be sent is written to the device queue, so a
 * normal online submit does not depend on IndexedDB at all.
 */
export async function uploadPhotosForSavedLog(options: {
  jobLocalId: string;
  serverJobLogId: number;
  employeeId: number | null;
  photos: PhotoSelection[];
  existingCount?: number;
}): Promise<{ uploaded: number; queued: number; errors: string[] }> {
  const result = { uploaded: 0, queued: 0, errors: [] as string[] };
  let count = options.existingCount ?? 0;

  for (const selection of options.photos) {
    const file = selection.file;
    if (count >= MAX_PHOTOS_PER_LOG) {
      result.errors.push(photoLimitMessage());
      break;
    }

    const compressed = await compressPhoto(file);
    if (compressed.size > MAX_PHOTO_BYTES) {
      result.errors.push('One photo is larger than 5 MB after compression, so it was not saved.');
      continue;
    }

    const localId = createPhotoLocalId();
    const mimeType = compressed.type || file.type || 'image/jpeg';
    const extension = photoExtension(mimeType) ?? 'jpg';
    const caption = selection.caption?.trim() ? selection.caption.trim().slice(0, 200) : null;
    const outcome = await postPhoto(options.serverJobLogId, localId, compressed, extension, caption);

    if (outcome.ok) {
      result.uploaded += 1;
      count += 1;
      continue;
    }

    result.errors.push(outcome.message);
    if (!outcome.retryable) continue;

    const created = createPhotoRecord({
      localId,
      jobLocalId: options.jobLocalId,
      employeeId: options.employeeId,
      draft: { localId, mimeType, size: compressed.size, caption },
      existingCount: count,
      createdAt: new Date().toISOString(),
      serverJobLogId: options.serverJobLogId,
    });
    if (!created.ok) {
      result.errors.push(created.message);
      continue;
    }
    try {
      await enqueuePhoto({ ...created.photo, blob: compressed });
      result.queued += 1;
      count += 1;
    } catch {
      result.errors.push('A photo could not be stored on this device.');
    }
  }

  return result;
}
