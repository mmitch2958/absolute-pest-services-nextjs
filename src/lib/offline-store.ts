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

const DB_NAME = 'aps-field-offline';
const DB_VERSION = 1;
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
