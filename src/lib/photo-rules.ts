/**
 * Job-log photo rules (STE-540 P10).
 *
 * Pure module: no browser API, no database, no clock reads unless the caller
 * passes `now`. Both the browser queue and the server routes use these rules,
 * so a tampered client cannot upload more photos, larger files or another
 * file type than the form allows.
 *
 * Unit tested in `scripts/photo-rules.test.ts`.
 */

import { isValidLocalId } from './offline-queue';

/** The office prints these photos on a service report; five is the legacy limit. */
export const MAX_PHOTOS_PER_LOG = 5;

/** Photos are compressed in the browser before upload; this is the hard stop. */
export const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

export const MAX_PHOTO_CAPTION_LENGTH = 200;

/** Object names and public URLs use this prefix. */
export const PHOTO_OBJECT_PREFIX = 'job-log-photos';

/** Served from `/api/job-photos/<jobLogId>/<localId>.<ext>`. */
export const PHOTO_URL_PREFIX = '/api/job-photos/';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heic',
};

const EXT_TO_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
};

export const ACCEPTED_PHOTO_TYPES = Object.keys(MIME_TO_EXT);

export interface PhotoIssue {
  field: string;
  message: string;
}

export type PhotoFileResult =
  | { ok: true; mimeType: string; extension: string; size: number }
  | { ok: false; issue: PhotoIssue };

/** Phone cameras send `image/jpeg`, `image/heic` or `image/heif`. */
export function photoExtension(mimeType: unknown): string | null {
  if (typeof mimeType !== 'string') return null;
  const normalized = mimeType.split(';')[0].trim().toLowerCase();
  return MIME_TO_EXT[normalized] ?? null;
}

export function photoContentType(extension: unknown): string | null {
  if (typeof extension !== 'string') return null;
  return EXT_TO_MIME[extension.trim().toLowerCase()] ?? null;
}

/** Check one selected file before it is compressed or stored on the device. */
export function validatePhotoFile(file: { type?: unknown; size?: unknown }): PhotoFileResult {
  const mimeType = typeof file?.type === 'string' ? file.type.split(';')[0].trim().toLowerCase() : '';
  const extension = photoExtension(mimeType);
  if (!extension) {
    return {
      ok: false,
      issue: {
        field: 'photo',
        message: 'Choose a photo in JPG, PNG, WEBP or HEIC format.',
      },
    };
  }

  const size = typeof file?.size === 'number' && Number.isFinite(file.size) ? file.size : -1;
  if (size <= 0) {
    return { ok: false, issue: { field: 'photo', message: 'This photo file is empty.' } };
  }
  if (size > MAX_PHOTO_BYTES) {
    return {
      ok: false,
      issue: {
        field: 'photo',
        message: 'This photo is larger than 5 MB. Take the photo again at a smaller size.',
      },
    };
  }

  return { ok: true, mimeType, extension, size: Math.round(size) };
}

/** Captions are optional, trimmed and capped; an empty caption becomes null. */
export function normalizeCaption(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed === '') return null;
  return trimmed.slice(0, MAX_PHOTO_CAPTION_LENGTH);
}

export function captionError(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (value.trim().length > MAX_PHOTO_CAPTION_LENGTH) {
    return `A photo caption can have at most ${MAX_PHOTO_CAPTION_LENGTH} characters.`;
  }
  return null;
}

/** True while another photo may be added to this job log. */
export function canAddPhoto(existingCount: number): boolean {
  return Number.isFinite(existingCount) && existingCount < MAX_PHOTOS_PER_LOG;
}

export function photoLimitMessage(): string {
  return `A job log can hold at most ${MAX_PHOTOS_PER_LOG} photos.`;
}

/**
 * The object name is derived from the log and the photo's device id, so a
 * retry overwrites the same object instead of creating a second copy. That is
 * what makes the offline upload idempotent without a schema change.
 */
export function photoObjectName(jobLogId: number, localId: string, extension: string): string {
  if (!Number.isInteger(jobLogId) || jobLogId <= 0) {
    throw new Error('A photo needs a saved job log.');
  }
  if (!isValidLocalId(localId)) {
    throw new Error('The photo identifier is not valid.');
  }
  const trimmed = extension.trim().toLowerCase().replace(/^\./, '');
  if (!photoContentType(trimmed)) {
    throw new Error('The photo file type is not supported.');
  }
  // `.jpeg` and `.jpg` are the same format; one extension keeps the object
  // name stable so a retry overwrites instead of adding a second copy.
  const normalized = trimmed === 'jpeg' ? 'jpg' : trimmed;
  return `${PHOTO_OBJECT_PREFIX}/${jobLogId}/${localId}.${normalized}`;
}

/** Public route for a stored object name. */
export function photoUrl(objectName: string): string {
  const marker = `${PHOTO_OBJECT_PREFIX}/`;
  const index = objectName.indexOf(marker);
  const relative = index >= 0 ? objectName.slice(index + marker.length) : objectName;
  return `${PHOTO_URL_PREFIX}${relative}`;
}

export function isPhotoUrl(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  return /^\/api\/job-photos\/\d{1,12}\/[A-Za-z0-9_-]{8,64}\.(jpg|jpeg|png|webp|heic)$/.test(value);
}

/** Parse the relative part of a photo URL into the pieces the storage read needs. */
export function parsePhotoUrl(
  value: unknown,
): { jobLogId: number; localId: string; extension: string; objectName: string } | null {
  if (typeof value !== 'string' || !value.startsWith(PHOTO_URL_PREFIX)) return null;
  const relative = value.slice(PHOTO_URL_PREFIX.length);
  const match = /^(\d{1,12})\/([A-Za-z0-9_-]{8,64})\.(jpg|jpeg|png|webp|heic)$/.exec(relative);
  if (!match) return null;
  const jobLogId = Number(match[1]);
  if (!Number.isInteger(jobLogId) || jobLogId <= 0) return null;
  const extension = match[3].toLowerCase() === 'jpeg' ? 'jpg' : match[3].toLowerCase();
  return {
    jobLogId,
    localId: match[2],
    extension,
    objectName: `${PHOTO_OBJECT_PREFIX}/${jobLogId}/${match[2]}.${extension}`,
  };
}

export interface PhotoCounts {
  total: number;
  remaining: number;
  atLimit: boolean;
}

export function countPhotos(existingCount: number): PhotoCounts {
  const total = Number.isFinite(existingCount) && existingCount > 0 ? Math.floor(existingCount) : 0;
  return {
    total,
    remaining: Math.max(0, MAX_PHOTOS_PER_LOG - total),
    atLimit: total >= MAX_PHOTOS_PER_LOG,
  };
}

export interface PhotoRow {
  id?: number;
  url: string;
  caption?: string | null;
  uploaded_at?: string | Date | null;
  uploadedAt?: string | Date | null;
}

/** Shapes photo rows for the field and admin screens. */
export function serializePhotos(rows: unknown): Array<{ id: number; url: string; caption: string | null; uploadedAt: string | null }> {
  if (!Array.isArray(rows)) return [];
  const photos: Array<{ id: number; url: string; caption: string | null; uploadedAt: string | null }> = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const row = raw as Record<string, unknown>;
    const url = typeof row.url === 'string' ? row.url : '';
    if (!isPhotoUrl(url)) continue;
    const id = typeof row.id === 'number' ? row.id : Number(row.id);
    if (!Number.isInteger(id) || id <= 0) continue;
    const uploaded = row.uploaded_at ?? row.uploadedAt ?? null;
    photos.push({
      id,
      url,
      caption: typeof row.caption === 'string' && row.caption.trim() !== '' ? row.caption.trim() : null,
      uploadedAt: uploaded ? new Date(uploaded as string | Date).toISOString() : null,
    });
  }
  return photos;
}
