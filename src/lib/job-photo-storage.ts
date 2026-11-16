/**
 * Durable storage for job-log photos (STE-540 P10).
 *
 * Photos go to the same Replit App Storage bucket the blog images already use,
 * under a separate `job-log-photos/` prefix. No new credential or bucket is
 * introduced; `PHOTO_STORAGE_BUCKET_ID` exists only to point photos at a
 * different bucket later.
 */

import { Client } from '@replit/object-storage';

export const PHOTO_BUCKET_ENV = 'PHOTO_STORAGE_BUCKET_ID';

export function photoBucketId(): string | null {
  const configured = process.env.PHOTO_STORAGE_BUCKET_ID?.trim();
  if (configured) return configured;
  const shared = process.env.BLOG_IMAGE_BUCKET_ID?.trim();
  return shared || null;
}

export function isPhotoStorageConfigured(): boolean {
  return photoBucketId() !== null;
}

let cachedClient: Client | null = null;

/** Throws when no bucket is configured; routes turn that into a 503. */
export function getPhotoStorageClient(): Client {
  const bucketId = photoBucketId();
  if (!bucketId) {
    throw new Error(
      'Photo storage is not configured. Set PHOTO_STORAGE_BUCKET_ID (or BLOG_IMAGE_BUCKET_ID) to the App Storage bucket id.',
    );
  }
  if (!cachedClient) {
    cachedClient = new Client({ bucketId });
  }
  return cachedClient;
}

export interface StoredPhoto {
  objectName: string;
}

export async function savePhotoBytes(
  objectName: string,
  buffer: Buffer,
): Promise<StoredPhoto> {
  const result = await getPhotoStorageClient().uploadFromBytes(objectName, buffer, { compress: false });
  if (!result.ok) {
    throw new Error(`Photo upload failed: ${result.error.message}`);
  }
  return { objectName };
}

export async function readPhotoBytes(objectName: string): Promise<Buffer | null> {
  const result = await getPhotoStorageClient().downloadAsBytes(objectName);
  if (!result.ok) return null;
  const first = Array.isArray(result.value) ? result.value[0] : result.value;
  if (!first) return null;
  return Buffer.isBuffer(first) ? first : Buffer.from(first as Uint8Array);
}
