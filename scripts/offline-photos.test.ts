import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PHOTO_BATCH,
  attachServerJobLogId,
  createPhotoRecord,
  isAcceptedPhotoType,
  isPhotoDue,
  isPhotoOwnedBy,
  isPhotoReady,
  photoRetryDelayMs,
  photoTooLarge,
  summarizePhotoQueue,
  trimPhotoSelection,
  type QueuedPhoto,
} from '../src/lib/offline-photos';
import { MAX_PHOTO_BYTES } from '../src/lib/photo-rules';

const NOW = Date.parse('2026-11-16T12:00:00.000Z');
const JOB_LOCAL_ID = 'job-local-1234';

function basePhoto(overrides: Partial<QueuedPhoto> = {}): QueuedPhoto {
  return {
    localId: 'photo-local-1',
    jobLocalId: JOB_LOCAL_ID,
    serverJobLogId: 77,
    employeeId: 5,
    mimeType: 'image/jpeg',
    extension: 'jpg',
    size: 900_000,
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

test('a valid selection becomes a pending photo record', () => {
  const result = createPhotoRecord({
    localId: 'photo-local-1',
    jobLocalId: JOB_LOCAL_ID,
    employeeId: 5,
    draft: { localId: 'photo-local-1', mimeType: 'image/jpeg', size: 900_000, caption: '  Sill  ' },
    existingCount: 0,
    createdAt: '2026-11-16T11:00:00.000Z',
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.photo.status, 'pending');
    assert.equal(result.photo.caption, 'Sill');
    assert.equal(result.photo.serverJobLogId, null);
    assert.equal(result.photo.extension, 'jpg');
    assert.equal(result.photo.size, 900_000);
  }
});

test('bad ids, the sixth photo and bad files are refused', () => {
  const shortId = createPhotoRecord({
    localId: 'short',
    jobLocalId: JOB_LOCAL_ID,
    employeeId: 5,
    draft: { localId: 'short', mimeType: 'image/jpeg', size: 10 },
    existingCount: 0,
    createdAt: '2026-11-16T11:00:00.000Z',
  });
  assert.equal(shortId.ok, false);

  const badJob = createPhotoRecord({
    localId: 'photo-local-1',
    jobLocalId: 'x',
    employeeId: 5,
    draft: { localId: 'photo-local-1', mimeType: 'image/jpeg', size: 10 },
    existingCount: 0,
    createdAt: '2026-11-16T11:00:00.000Z',
  });
  assert.equal(badJob.ok, false);

  const sixth = createPhotoRecord({
    localId: 'photo-local-1',
    jobLocalId: JOB_LOCAL_ID,
    employeeId: 5,
    draft: { localId: 'photo-local-1', mimeType: 'image/jpeg', size: 10 },
    existingCount: 5,
    createdAt: '2026-11-16T11:00:00.000Z',
  });
  assert.equal(sixth.ok, false);
  if (!sixth.ok) assert.match(sixth.message, /at most 5 photos/);

  const badType = createPhotoRecord({
    localId: 'photo-local-1',
    jobLocalId: JOB_LOCAL_ID,
    employeeId: 5,
    draft: { localId: 'photo-local-1', mimeType: 'application/pdf', size: 10 },
    existingCount: 0,
    createdAt: '2026-11-16T11:00:00.000Z',
  });
  assert.equal(badType.ok, false);
});

test('a bad server id is refused', () => {
  const result = createPhotoRecord({
    localId: 'photo-local-1',
    jobLocalId: JOB_LOCAL_ID,
    employeeId: null,
    draft: { localId: 'photo-local-1', mimeType: 'image/png', size: 100 },
    existingCount: 0,
    createdAt: '2026-11-16T11:00:00.000Z',
    serverJobLogId: 0,
  });
  assert.equal(result.ok, false);
});

test('photos wait for the job log before they are ready', () => {
  assert.equal(isPhotoReady(basePhoto({ serverJobLogId: null })), false);
  assert.equal(isPhotoReady(basePhoto({ serverJobLogId: 3 })), true);
  assert.equal(isPhotoReady(basePhoto({ status: 'uploaded' })), false);
  assert.equal(isPhotoDue(basePhoto({ serverJobLogId: null }), NOW), false);
  assert.equal(isPhotoDue(basePhoto(), NOW), true);
});

test('photo retries back off to five minutes', () => {
  assert.equal(photoRetryDelayMs(0), 0);
  assert.equal(photoRetryDelayMs(1), 5_000);
  assert.equal(photoRetryDelayMs(2), 10_000);
  assert.equal(photoRetryDelayMs(3), 20_000);
  assert.equal(photoRetryDelayMs(30), 5 * 60 * 1000);
});

test('a photo is due only after its retry delay', () => {
  const photo = basePhoto({ attempts: 2, lastAttemptAt: '2026-11-16T11:59:55.000Z' });
  assert.equal(isPhotoDue(photo, NOW), false);
  assert.equal(isPhotoDue(photo, NOW + 5_000), true);
});

test('employee scoping keeps another technician photos off this screen', () => {
  assert.equal(isPhotoOwnedBy(basePhoto({ employeeId: 5 }), 5), true);
  assert.equal(isPhotoOwnedBy(basePhoto({ employeeId: 6 }), 5), false);
  assert.equal(isPhotoOwnedBy(basePhoto({ employeeId: null }), null), true);
});

test('accepting a job log gives its photos the server id exactly once', () => {
  const photos = [
    basePhoto({ localId: 'a', serverJobLogId: null }),
    basePhoto({ localId: 'b', serverJobLogId: 9 }),
    basePhoto({ localId: 'c', jobLocalId: 'other-job-1', serverJobLogId: null }),
  ];
  const updated = attachServerJobLogId(photos, JOB_LOCAL_ID, 88);
  assert.equal(updated[0].serverJobLogId, 88);
  assert.equal(updated[1].serverJobLogId, 9);
  assert.equal(updated[2].serverJobLogId, null);

  const unchanged = attachServerJobLogId(photos, JOB_LOCAL_ID, 0);
  assert.equal(unchanged[0].serverJobLogId, null);
});

test('the queue summary separates waiting, ready and failed photos', () => {
  const summary = summarizePhotoQueue([
    basePhoto({ localId: 'a', serverJobLogId: null }),
    basePhoto({ localId: 'b', serverJobLogId: 4, status: 'failed' }),
    basePhoto({ localId: 'c', serverJobLogId: 4, status: 'uploaded' }),
  ]);
  assert.deepEqual(summary, { waitingForLog: 1, ready: 1, failed: 1, uploaded: 1, total: 3 });
});

test('size, type and selection trimming rules', () => {
  assert.equal(photoTooLarge(MAX_PHOTO_BYTES + 1), true);
  assert.equal(photoTooLarge(MAX_PHOTO_BYTES), false);
  assert.equal(isAcceptedPhotoType('image/heic'), true);
  assert.equal(isAcceptedPhotoType('image/tiff'), false);

  const many = [1, 2, 3, 4, 5, 6, 7];
  const trimmed = trimPhotoSelection(many, 5);
  assert.deepEqual(trimmed.kept, [1, 2, 3, 4, 5]);
  assert.equal(trimmed.dropped, 2);
  assert.equal(trimPhotoSelection([1], 5).dropped, 0);
  assert.equal(MAX_PHOTO_BATCH, 5);
});
