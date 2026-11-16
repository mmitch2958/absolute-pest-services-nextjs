import test from 'node:test';
import assert from 'node:assert/strict';
import type { QueuedPhoto } from '../src/lib/offline-photos';
import {
  syncQueuedPhotos,
  type PhotoSyncStore,
  type PhotoUploadOutcome,
} from '../src/lib/offline-photo-sync';

const NOW = Date.parse('2026-11-16T12:00:00.000Z');

function photo(overrides: Partial<QueuedPhoto> = {}): QueuedPhoto {
  return {
    localId: 'photo-local-1',
    jobLocalId: 'job-local-1234',
    serverJobLogId: 10,
    employeeId: 5,
    mimeType: 'image/jpeg',
    extension: 'jpg',
    size: 1000,
    caption: null,
    createdAt: '2026-11-16T11:00:00.000Z',
    status: 'pending',
    attempts: 0,
    lastAttemptAt: null,
    lastError: null,
    url: null,
    ...overrides,
  };
}

interface FakeStore extends PhotoSyncStore {
  records: QueuedPhoto[];
  uploaded: Array<{ localId: string; url: string }>;
  failures: Array<{ localId: string; error: string }>;
}

function fakeStore(initial: QueuedPhoto[]): FakeStore {
  const state: FakeStore = {
    records: [...initial],
    uploaded: [],
    failures: [],
    async listDue(nowMs, limit) {
      return state.records.slice(0, limit);
    },
    async count() {
      return state.records.length;
    },
    async markUploaded(localId, url) {
      state.uploaded.push({ localId, url });
      state.records = state.records.map((record) =>
        record.localId === localId ? { ...record, status: 'uploaded', url } : record,
      );
    },
    async remove(localId) {
      state.records = state.records.filter((record) => record.localId !== localId);
    },
    async markFailed(localId, error) {
      state.failures.push({ localId, error });
      state.records = state.records.map((record) =>
        record.localId === localId
          ? { ...record, status: 'failed', attempts: record.attempts + 1, lastAttemptAt: new Date(NOW).toISOString(), lastError: error }
          : record,
      );
    },
  };
  return state;
}

test('uploads every ready photo and removes it from the device', async () => {
  const store = fakeStore([photo({ localId: 'a' }), photo({ localId: 'b' })]);
  const summary = await syncQueuedPhotos({
    store,
    nowMs: NOW,
    upload: async (item): Promise<PhotoUploadOutcome> => ({ ok: true, url: `/api/job-photos/10/${item.localId}.jpg` }),
  });

  assert.equal(summary.attempted, 2);
  assert.equal(summary.uploaded, 2);
  assert.equal(summary.failed, 0);
  assert.equal(summary.remaining, 0);
  assert.deepEqual(store.uploaded.map((entry) => entry.localId), ['a', 'b']);
});

test('a photo whose job log is not saved yet is left alone', async () => {
  const store = fakeStore([photo({ localId: 'a', serverJobLogId: null })]);
  let uploads = 0;
  const summary = await syncQueuedPhotos({
    store,
    nowMs: NOW,
    upload: async () => {
      uploads += 1;
      return { ok: true, url: '/x.jpg' };
    },
  });

  assert.equal(uploads, 0);
  assert.equal(summary.attempted, 0);
  assert.equal(summary.remaining, 1);
});

test('one refused photo does not stop the others', async () => {
  const store = fakeStore([photo({ localId: 'a' }), photo({ localId: 'b' }), photo({ localId: 'c' })]);
  const summary = await syncQueuedPhotos({
    store,
    nowMs: NOW,
    upload: async (item) => {
      if (item.localId === 'b') return { ok: false, message: 'Photo refused.', retryable: true };
      return { ok: true, url: `/api/job-photos/10/${item.localId}.jpg` };
    },
  });

  assert.equal(summary.uploaded, 2);
  assert.equal(summary.failed, 1);
  assert.equal(summary.remaining, 1);
  assert.deepEqual(summary.errors, ['Photo refused.']);
  assert.equal(store.records[0].localId, 'b');
});

test('a network failure keeps every photo and reports it once', async () => {
  const store = fakeStore([photo({ localId: 'a' }), photo({ localId: 'b' })]);
  const summary = await syncQueuedPhotos({
    store,
    nowMs: NOW,
    upload: async () => {
      throw new Error('network down');
    },
  });

  assert.equal(summary.attempted, 2);
  assert.equal(summary.uploaded, 0);
  assert.equal(summary.failed, 2);
  assert.equal(summary.remaining, 2);
  assert.equal(summary.errors.length, 1);
  assert.match(summary.errors[0], /No connection/);
});

test('a permanent refusal is not retried in the same run', async () => {
  const store = fakeStore([photo({ localId: 'a' })]);
  let attempts = 0;
  const summary = await syncQueuedPhotos({
    store,
    nowMs: NOW,
    maxRounds: 3,
    upload: async () => {
      attempts += 1;
      return { ok: false, message: 'Photo limit reached.', retryable: false };
    },
  });

  assert.equal(attempts, 1);
  assert.equal(summary.failed, 1);
});

test('an unreadable store stops cleanly', async () => {
  const store = fakeStore([]);
  store.listDue = async () => {
    throw new Error('storage blocked');
  };
  const summary = await syncQueuedPhotos({
    store,
    nowMs: NOW,
    upload: async () => ({ ok: true, url: '/x.jpg' }),
  });
  assert.equal(summary.attempted, 0);
  assert.match(summary.errors[0], /could not be read/);
});
