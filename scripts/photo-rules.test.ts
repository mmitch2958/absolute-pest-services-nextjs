import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_PHOTOS_PER_LOG,
  MAX_PHOTO_BYTES,
  canAddPhoto,
  captionError,
  countPhotos,
  isPhotoUrl,
  normalizeCaption,
  parsePhotoUrl,
  photoContentType,
  photoExtension,
  photoObjectName,
  photoUrl,
  serializePhotos,
  validatePhotoFile,
} from '../src/lib/photo-rules';

test('accepted photo formats map to an extension', () => {
  assert.equal(photoExtension('image/jpeg'), 'jpg');
  assert.equal(photoExtension('image/jpeg; charset=binary'), 'jpg');
  assert.equal(photoExtension('IMAGE/PNG'), 'png');
  assert.equal(photoExtension('image/webp'), 'webp');
  assert.equal(photoExtension('image/heic'), 'heic');
  assert.equal(photoExtension('image/heif'), 'heic');
  assert.equal(photoExtension('image/gif'), null);
  assert.equal(photoExtension('application/pdf'), null);
  assert.equal(photoExtension(undefined), null);
});

test('content types come back from a stored extension', () => {
  assert.equal(photoContentType('jpg'), 'image/jpeg');
  assert.equal(photoContentType('JPEG'), 'image/jpeg');
  assert.equal(photoContentType('heic'), 'image/heic');
  assert.equal(photoContentType('exe'), null);
});

test('a valid photo passes the file check', () => {
  const result = validatePhotoFile({ type: 'image/jpeg', size: 1_200_000 });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.mimeType, 'image/jpeg');
    assert.equal(result.extension, 'jpg');
    assert.equal(result.size, 1_200_000);
  }
});

test('wrong type, empty file and oversized file are refused with a readable message', () => {
  const wrongType = validatePhotoFile({ type: 'application/pdf', size: 100 });
  assert.equal(wrongType.ok, false);
  if (!wrongType.ok) assert.match(wrongType.issue.message, /JPG, PNG, WEBP or HEIC/);

  const empty = validatePhotoFile({ type: 'image/png', size: 0 });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.match(empty.issue.message, /empty/);

  const tooBig = validatePhotoFile({ type: 'image/png', size: MAX_PHOTO_BYTES + 1 });
  assert.equal(tooBig.ok, false);
  if (!tooBig.ok) assert.match(tooBig.issue.message, /5 MB/);

  const exactlyAtLimit = validatePhotoFile({ type: 'image/png', size: MAX_PHOTO_BYTES });
  assert.equal(exactlyAtLimit.ok, true);
});

test('captions are trimmed, capped and optional', () => {
  assert.equal(normalizeCaption('  Cracked sill  '), 'Cracked sill');
  assert.equal(normalizeCaption('   '), null);
  assert.equal(normalizeCaption(null), null);
  assert.equal(normalizeCaption(42), null);
  assert.equal(captionError('short'), null);
  assert.equal(captionError(null), null);
  assert.ok(captionError('x'.repeat(201)));
  assert.equal(normalizeCaption('y'.repeat(300))?.length, 200);
});

test('the photo limit is five per job log', () => {
  assert.equal(MAX_PHOTOS_PER_LOG, 5);
  assert.equal(canAddPhoto(0), true);
  assert.equal(canAddPhoto(4), true);
  assert.equal(canAddPhoto(5), false);
  assert.equal(canAddPhoto(9), false);

  assert.deepEqual(countPhotos(0), { total: 0, remaining: 5, atLimit: false });
  assert.deepEqual(countPhotos(4), { total: 4, remaining: 1, atLimit: false });
  assert.deepEqual(countPhotos(5), { total: 5, remaining: 0, atLimit: true });
});

test('the object name is stable for a log and photo id, so a retry overwrites', () => {
  const first = photoObjectName(42, 'photo-id-1234', 'jpg');
  const second = photoObjectName(42, 'photo-id-1234', '.jpeg');
  assert.equal(first, 'job-log-photos/42/photo-id-1234.jpg');
  assert.equal(second, first);
  assert.equal(photoUrl(first), '/api/job-photos/42/photo-id-1234.jpg');
});

test('invalid ids and extensions cannot build an object name', () => {
  assert.throws(() => photoObjectName(0, 'photo-id-1234', 'jpg'), /saved job log/);
  assert.throws(() => photoObjectName(12, 'bad', 'jpg'), /identifier/);
  assert.throws(() => photoObjectName(12, 'photo-id-1234', 'exe'), /not supported/);
});

test('photo URLs round-trip and reject other paths', () => {
  const url = '/api/job-photos/7/local-photo-abc.jpg';
  assert.equal(isPhotoUrl(url), true);
  assert.equal(isPhotoUrl('https://evil.example/photo.jpg'), false);
  assert.equal(isPhotoUrl('/api/job-photos/../../etc/passwd'), false);
  assert.equal(isPhotoUrl('/api/blog-images/x.jpg'), false);

  const parsed = parsePhotoUrl(url);
  assert.ok(parsed);
  assert.equal(parsed?.jobLogId, 7);
  assert.equal(parsed?.localId, 'local-photo-abc');
  assert.equal(parsed?.extension, 'jpg');
  assert.equal(parsed?.objectName, 'job-log-photos/7/local-photo-abc.jpg');

  assert.equal(parsePhotoUrl('/api/job-photos/7/a.png'), null);
  assert.equal(parsePhotoUrl('/api/job-photos/zero/local-photo-abc.jpg'), null);
});

test('serializePhotos keeps signed-in rows and drops junk', () => {
  const rows = [
    { id: 1, url: '/api/job-photos/9/photo-abcdefgh.jpg', caption: ' Before ', uploaded_at: '2026-11-16T10:00:00.000Z' },
    { id: 2, url: 'https://example.com/x.jpg', caption: null },
    { id: 3, url: '/api/job-photos/9/photo-abcdefgh2.png', caption: '   ' },
    null,
    'text',
    { id: 'x', url: '/api/job-photos/9/photo-abcdefgh3.jpg' },
  ];
  const photos = serializePhotos(rows);
  assert.equal(photos.length, 2);
  assert.equal(photos[0].caption, 'Before');
  assert.equal(photos[1].caption, null);
  assert.equal(serializePhotos('nope').length, 0);
});
