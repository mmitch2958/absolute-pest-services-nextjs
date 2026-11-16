/**
 * IndexedDB store for unsent job logs (STE-540 P9).
 *
 * Browser-only. Every function rejects or resolves empty when IndexedDB is
 * not available, so the login and online submit paths keep working in any
 * environment (SSR, private mode with storage disabled).
 *
 * The record shape is defined in `offline-queue.ts`; this file only moves
 * those records in and out of the database.
 */

import { isDueForSync, isOwnedBy, type QueuedJobLog } from './offline-queue';
import { isPhotoDue, isPhotoOwnedBy, type QueuedPhoto } from './offline-photos';

const DB_NAME = 'aps-field-offline';
const DB_VERSION = 2;
/** Added in P10: photos waiting for the office, and the job history copy. */
const PHOTO_STORE = 'job_log_photos';
const HISTORY_STORE = 'job_history';
const STORE_NAME = 'job_logs';

let dbPromise: Promise<IDBDatabase> | null = null;

export function offlineStorageSupported(): boolean {
  return typeof indexedDB !== 'undefined';
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Offline storage request failed.'));
  });
}

function openDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Offline storage is not available here.'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'localId' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(PHOTO_STORE)) {
        const photos = db.createObjectStore(PHOTO_STORE, { keyPath: 'localId' });
        photos.createIndex('jobLocalId', 'jobLocalId', { unique: false });
        photos.createIndex('createdAt', 'createdAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(HISTORY_STORE)) {
        db.createObjectStore(HISTORY_STORE, { keyPath: 'employeeId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open offline storage.'));
    request.onblocked = () => reject(new Error('Offline storage is blocked by another tab.'));
  }).catch((error) => {
    dbPromise = null;
    throw error;
  });

  return dbPromise;
}

function sortOldestFirst(records: QueuedJobLog[]): QueuedJobLog[] {
  return records.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}

export async function enqueueJobLog(record: QueuedJobLog): Promise<QueuedJobLog> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save the job log on this device.'));
    tx.onabort = () => reject(tx.error ?? new Error('Could not save the job log on this device.'));
  });
  return record;
}

export async function listQueuedJobLogs(): Promise<QueuedJobLog[]> {
  if (!offlineStorageSupported()) return [];
  try {
    const db = await openDb();
    const records = await requestToPromise(
      db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll() as IDBRequest<QueuedJobLog[]>,
    );
    return sortOldestFirst(records ?? []);
  } catch {
    return [];
  }
}

export async function listDueJobLogs(
  nowMs: number,
  limit: number,
  employeeId?: number,
): Promise<QueuedJobLog[]> {
  const records = await listQueuedJobLogs();
  return records
    .filter((record) => (employeeId === undefined ? true : isOwnedBy(record, employeeId)))
    .filter((record) => isDueForSync(record, nowMs))
    .slice(0, Math.max(1, limit));
}

export async function countQueuedJobLogs(employeeId?: number): Promise<number> {
  const records = await listQueuedJobLogs();
  if (employeeId === undefined) return records.length;
  return records.filter((record) => isOwnedBy(record, employeeId)).length;
}

export async function removeJobLog(localId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(localId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not clear the sent job log.'));
    tx.onabort = () => reject(tx.error ?? new Error('Could not clear the sent job log.'));
  });
}

/**
 * Record a failed attempt: bump the counter, keep the payload, and let the
 * caller's backoff rule decide when to try again.
 */
export async function markJobLogFailed(
  localId: string,
  error: string,
  nowIso: string,
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const getRequest = store.get(localId) as IDBRequest<QueuedJobLog | undefined>;
    getRequest.onsuccess = () => {
      const record = getRequest.result;
      if (!record) return;
      store.put({
        ...record,
        status: 'failed',
        attempts: (record.attempts ?? 0) + 1,
        lastAttemptAt: nowIso,
        lastError: error.slice(0, 300),
      } satisfies QueuedJobLog);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not update the queued job log.'));
    tx.onabort = () => reject(tx.error ?? new Error('Could not update the queued job log.'));
  });
}

// ─── Photo queue (STE-540 P10) ───────────────────────────────────────────────

/** A queued photo plus the compressed bytes kept on this device. */
export type StoredPhoto = QueuedPhoto & { blob: Blob };

function sortPhotosOldestFirst(records: StoredPhoto[]): StoredPhoto[] {
  return records.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
}

export async function enqueuePhoto(record: StoredPhoto): Promise<StoredPhoto> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, 'readwrite');
    tx.objectStore(PHOTO_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save the photo on this device.'));
    tx.onabort = () => reject(tx.error ?? new Error('Could not save the photo on this device.'));
  });
  return record;
}

export async function listStoredPhotos(): Promise<StoredPhoto[]> {
  if (!offlineStorageSupported()) return [];
  try {
    const db = await openDb();
    const records = await requestToPromise(
      db.transaction(PHOTO_STORE, 'readonly').objectStore(PHOTO_STORE).getAll() as IDBRequest<StoredPhoto[]>,
    );
    return sortPhotosOldestFirst(records ?? []);
  } catch {
    return [];
  }
}

export async function listDuePhotos(
  nowMs: number,
  limit: number,
  employeeId?: number,
): Promise<StoredPhoto[]> {
  const records = await listStoredPhotos();
  return records
    .filter((record) => (employeeId === undefined ? true : isPhotoOwnedBy(record, employeeId)))
    .filter((record) => isPhotoDue(record, nowMs))
    .slice(0, Math.max(1, limit));
}

export async function countQueuedPhotos(employeeId?: number): Promise<number> {
  const records = await listStoredPhotos();
  if (employeeId === undefined) return records.length;
  return records.filter((record) => isPhotoOwnedBy(record, employeeId)).length;
}

export async function removePhoto(localId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, 'readwrite');
    tx.objectStore(PHOTO_STORE).delete(localId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not clear the sent photo.'));
    tx.onabort = () => reject(tx.error ?? new Error('Could not clear the sent photo.'));
  });
}

export async function markPhotoFailed(
  localId: string,
  error: string,
  nowIso: string,
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, 'readwrite');
    const store = tx.objectStore(PHOTO_STORE);
    const getRequest = store.get(localId) as IDBRequest<StoredPhoto | undefined>;
    getRequest.onsuccess = () => {
      const record = getRequest.result;
      if (!record) return;
      store.put({
        ...record,
        status: 'failed',
        attempts: (record.attempts ?? 0) + 1,
        lastAttemptAt: nowIso,
        lastError: error.slice(0, 300),
      } satisfies StoredPhoto);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not update the queued photo.'));
    tx.onabort = () => reject(tx.error ?? new Error('Could not update the queued photo.'));
  });
}

export async function markPhotoUploaded(
  localId: string,
  url: string,
  nowIso: string,
): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, 'readwrite');
    const store = tx.objectStore(PHOTO_STORE);
    const getRequest = store.get(localId) as IDBRequest<StoredPhoto | undefined>;
    getRequest.onsuccess = () => {
      const record = getRequest.result;
      if (!record) return;
      store.put({
        ...record,
        status: 'uploaded',
        url,
        lastAttemptAt: nowIso,
        lastError: null,
      } satisfies StoredPhoto);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not update the sent photo.'));
    tx.onabort = () => reject(tx.error ?? new Error('Could not update the sent photo.'));
  });
}

/**
 * The office accepted a job log. Give every photo waiting on it the server id
 * so the next sync pass can upload them.
 */
export async function attachPhotosToJobLog(
  jobLocalId: string,
  serverJobLogId: number,
): Promise<number> {
  if (!Number.isInteger(serverJobLogId) || serverJobLogId <= 0) return 0;
  const records = await listStoredPhotos();
  const waiting = records.filter(
    (record) => record.jobLocalId === jobLocalId && record.serverJobLogId === null,
  );
  if (waiting.length === 0) return 0;

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(PHOTO_STORE, 'readwrite');
    const store = tx.objectStore(PHOTO_STORE);
    for (const record of waiting) {
      store.put({ ...record, serverJobLogId } satisfies StoredPhoto);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not link the photos to the job log.'));
    tx.onabort = () => reject(tx.error ?? new Error('Could not link the photos to the job log.'));
  });
  return waiting.length;
}

// ─── Job history copy (STE-540 P10) ─────────────────────────────────────────

export interface StoredHistory {
  employeeId: number;
  logs: unknown[];
  cachedAt: string;
}

export async function saveJobHistory(
  employeeId: number,
  logs: unknown[],
  cachedAt: string,
): Promise<void> {
  if (!Number.isInteger(employeeId) || employeeId <= 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(HISTORY_STORE, 'readwrite');
    tx.objectStore(HISTORY_STORE).put({
      employeeId,
      // Keep the copy small; the screen shows 50 records at most anyway.
      logs: Array.isArray(logs) ? logs.slice(0, 50) : [],
      cachedAt,
    } satisfies StoredHistory);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('Could not save the job history on this device.'));
    tx.onabort = () => reject(tx.error ?? new Error('Could not save the job history on this device.'));
  });
}

export async function readJobHistory(employeeId: number): Promise<StoredHistory | null> {
  if (!offlineStorageSupported() || !Number.isInteger(employeeId) || employeeId <= 0) return null;
  try {
    const db = await openDb();
    const record = await requestToPromise(
      db.transaction(HISTORY_STORE, 'readonly').objectStore(HISTORY_STORE).get(employeeId) as IDBRequest<
        StoredHistory | undefined
      >,
    );
    return record ?? null;
  } catch {
    return null;
  }
}
