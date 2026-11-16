import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORY_STALE_AFTER_MS,
  cachedHistoryLabel,
  isHistoryStale,
  normalizeHistoryLog,
  normalizeHistoryLogs,
  planHistoryLoad,
  shouldUseCachedHistory,
} from '../src/lib/offline-history';

const NOW = Date.parse('2026-11-16T12:00:00.000Z');

test('the saved copy is used only when the live list cannot be loaded', () => {
  assert.equal(shouldUseCachedHistory({ online: true, requestFailed: false, hasCache: true }), false);
  assert.equal(shouldUseCachedHistory({ online: false, requestFailed: false, hasCache: true }), true);
  assert.equal(shouldUseCachedHistory({ online: true, requestFailed: true, hasCache: true }), true);
  assert.equal(shouldUseCachedHistory({ online: false, requestFailed: true, hasCache: false }), false);

  assert.deepEqual(planHistoryLoad({ online: false, requestFailed: false, hasCache: true }), {
    useCache: true,
    showBanner: true,
  });
  assert.deepEqual(planHistoryLoad({ online: true, requestFailed: false, hasCache: true }), {
    useCache: false,
    showBanner: false,
  });
});

test('a copy older than a day is stale', () => {
  assert.equal(isHistoryStale('2026-11-16T11:00:00.000Z', NOW), false);
  assert.equal(isHistoryStale('2026-11-15T13:00:00.000Z', NOW), false);
  assert.equal(isHistoryStale('2026-11-14T11:00:00.000Z', NOW), true);
  assert.equal(isHistoryStale(null, NOW), true);
  assert.equal(isHistoryStale('not-a-date', NOW), true);
  assert.equal(HISTORY_STALE_AFTER_MS, 24 * 60 * 60 * 1000);
});

test('the banner says when the copy was saved', () => {
  const label = cachedHistoryLabel('2026-11-16T11:42:00.000Z');
  assert.match(label, /^Saved copy from /);
  assert.match(label, /Nov 16/);
  assert.equal(cachedHistoryLabel(null), 'Saved copy');
});

test('a history record keeps only the screen fields and valid photos', () => {
  const normalized = normalizeHistoryLog({
    id: 12,
    customer_name: 'Dana Reed',
    site_location: 'Main House',
    site_address: '1 Oak St',
    serviced_area: 'Kitchen',
    work_performed: 'Treated baseboards.',
    job_date: '2026-11-15T00:00:00.000Z',
    status: 'completed',
    amount: '250.00',
    materials: [{ type: 'product' }],
    service_rate_id: 3,
    client_phone: '555-0100',
    client_email: null,
    client_address: '1 Oak St',
    secret_internal_note: 'must not be cached',
    photos: [
      { id: 1, url: '/api/job-photos/12/photo-abcdefgh.jpg', caption: 'Sill' },
      { id: 2, url: null },
      'junk',
    ],
  });

  assert.ok(normalized);
  assert.equal(normalized?.id, 12);
  assert.equal(normalized?.customer_name, 'Dana Reed');
  assert.equal(normalized?.secret_internal_note, undefined);
  const photos = normalized?.photos as Array<{ id: number; url: string; caption: string | null }>;
  assert.equal(photos.length, 1);
  assert.equal(photos[0].caption, 'Sill');
});

test('records without a usable id are dropped', () => {
  assert.equal(normalizeHistoryLog(null), null);
  assert.equal(normalizeHistoryLog({ id: 0 }), null);
  assert.equal(normalizeHistoryLog({ id: 'x' }), null);
  assert.equal(normalizeHistoryLogs('not an array').length, 0);
  assert.equal(normalizeHistoryLogs([{ id: 1 }, { id: 2 }, null]).length, 2);
});
