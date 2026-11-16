import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_PAGE_SIZE,
  JobLogFilterError,
  MAX_PAGE_SIZE,
  isIsoDate,
  isJobLogFilterError,
  parseJobLogListFilters,
} from '../src/lib/job-log-filters';

test('defaults to page 1 with no filters applied', () => {
  const filters = parseJobLogListFilters({});
  assert.equal(filters.search, null);
  assert.equal(filters.searchPattern, null);
  assert.equal(filters.status, null);
  assert.equal(filters.dateFrom, null);
  assert.equal(filters.dateTo, null);
  assert.equal(filters.page, 1);
  assert.equal(filters.limit, DEFAULT_PAGE_SIZE);
  assert.equal(filters.offset, 0);
});

test('treats blank query values as absent', () => {
  const filters = parseJobLogListFilters({
    search: '   ',
    status: '',
    dateFrom: '',
    dateTo: '',
    page: '',
    limit: '',
  });
  assert.equal(filters.search, null);
  assert.equal(filters.status, null);
  assert.equal(filters.dateFrom, null);
  assert.equal(filters.page, 1);
  assert.equal(filters.limit, DEFAULT_PAGE_SIZE);
});

test('keeps search, status and both dates together', () => {
  const filters = parseJobLogListFilters({
    search: '  Newark  ',
    status: 'Completed',
    dateFrom: '2026-01-01',
    dateTo: '2026-03-31',
  });
  assert.equal(filters.search, 'Newark');
  assert.equal(filters.searchPattern, '%Newark%');
  assert.equal(filters.status, 'completed');
  assert.equal(filters.dateFrom, '2026-01-01');
  assert.equal(filters.dateTo, '2026-03-31');
});

test('truncates an overlong search term instead of rejecting it', () => {
  const filters = parseJobLogListFilters({ search: 'a'.repeat(500) });
  assert.equal(filters.search?.length, 200);
  assert.equal(filters.searchPattern?.length, 202);
});

test('rejects an unknown status', () => {
  assert.throws(() => parseJobLogListFilters({ status: 'archived' }), JobLogFilterError);
});

test('rejects malformed dates instead of letting the query fail at ::date', () => {
  for (const dateFrom of ['11/15/2026', '2026-13-01', '2026-02-30', 'yesterday']) {
    assert.throws(
      () => parseJobLogListFilters({ dateFrom }),
      (err: unknown) => isJobLogFilterError(err) && /start date/.test(err.message),
    );
  }
  assert.throws(
    () => parseJobLogListFilters({ dateTo: '2026-00-10' }),
    (err: unknown) => isJobLogFilterError(err) && /end date/.test(err.message),
  );
});

test('rejects a reversed date range', () => {
  assert.throws(
    () => parseJobLogListFilters({ dateFrom: '2026-04-01', dateTo: '2026-03-01' }),
    (err: unknown) => isJobLogFilterError(err) && /on or before/.test(err.message),
  );
});

test('accepts a single-day range', () => {
  const filters = parseJobLogListFilters({ dateFrom: '2026-03-01', dateTo: '2026-03-01' });
  assert.equal(filters.dateFrom, '2026-03-01');
  assert.equal(filters.dateTo, '2026-03-01');
});

test('computes offset from page and limit', () => {
  const filters = parseJobLogListFilters({ page: '3', limit: '25' });
  assert.equal(filters.page, 3);
  assert.equal(filters.limit, 25);
  assert.equal(filters.offset, 50);
});

test('clamps page and limit to safe bounds', () => {
  const low = parseJobLogListFilters({ page: '0', limit: '0' });
  assert.equal(low.page, 1);
  assert.equal(low.limit, DEFAULT_PAGE_SIZE);

  const high = parseJobLogListFilters({ page: 'not-a-number', limit: '5000' });
  assert.equal(high.page, 1);
  assert.equal(high.limit, MAX_PAGE_SIZE);

  const negative = parseJobLogListFilters({ page: '-4', limit: '-10' });
  assert.equal(negative.page, 1);
  assert.equal(negative.limit, DEFAULT_PAGE_SIZE);
});

test('isIsoDate accepts real dates only', () => {
  assert.equal(isIsoDate('2026-11-15'), true);
  assert.equal(isIsoDate('2024-02-29'), true);
  assert.equal(isIsoDate('2026-02-29'), false);
  assert.equal(isIsoDate('2026-1-5'), false);
  assert.equal(isIsoDate(''), false);
});
