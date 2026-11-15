import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  JobLogValidationError,
  isJobLogValidationError,
  parseAmount,
  parseJobDate,
} from '../src/lib/job-log-validation';

test('accepts the YYYY-MM-DD value produced by the date input', () => {
  const parsed = parseJobDate('2026-11-15');
  assert.equal(parsed.toISOString(), '2026-11-15T00:00:00.000Z');
});

test('accepts a full ISO timestamp and a valid Date', () => {
  assert.equal(parseJobDate('2026-11-15T14:30:00.000Z').toISOString(), '2026-11-15T14:30:00.000Z');
  const date = new Date('2026-11-15T14:30:00.000Z');
  assert.equal(parseJobDate(date), date);
});

test('accepts a finite epoch value', () => {
  const parsed = parseJobDate(1763200000000);
  assert.equal(parsed.getTime(), 1763200000000);
});

test('rejects empty, invalid and non-finite job dates with a friendly message', () => {
  for (const value of ['', '   ', 'not-a-date', undefined, null, Number.NaN, Number.POSITIVE_INFINITY, {}]) {
    assert.throws(
      () => parseJobDate(value),
      (error: Error) => {
        assert.ok(error instanceof JobLogValidationError);
        assert.equal(error.message, 'Enter a valid job date.');
        return true;
      },
      `expected rejection for ${String(value)}`,
    );
  }
});

test('normalizes amounts to two decimals', () => {
  assert.equal(parseAmount('200'), '200.00');
  assert.equal(parseAmount('200.5'), '200.50');
  assert.equal(parseAmount(' 12.34 '), '12.34');
  assert.equal(parseAmount(75), '75.00');
  assert.equal(parseAmount('0'), '0.00');
});

test('a required amount rejects missing or empty values instead of defaulting', () => {
  for (const value of ['', '   ', undefined, null]) {
    assert.throws(
      () => parseAmount(value, { required: true }),
      /Enter the amount charged for this job\./,
      `expected required-amount rejection for ${String(value)}`,
    );
  }
});

test('an optional amount may be cleared', () => {
  assert.equal(parseAmount(''), null);
  assert.equal(parseAmount(undefined), null);
  assert.equal(parseAmount(null), null);
});

test('rejects malformed, negative and out-of-range amounts', () => {
  for (const value of ['abc', '1.234', '-5', '1e5', '$200', '200,00', '.50']) {
    assert.throws(
      () => parseAmount(value),
      /Enter a valid amount with up to 2 decimal places\./,
      `expected format rejection for ${value}`,
    );
  }
  assert.throws(() => parseAmount('100000000'), /between 0 and 99999999\.99/);
});

test('identifies validation errors so routes can answer 400 instead of 500', () => {
  assert.equal(isJobLogValidationError(new JobLogValidationError('Enter a valid job date.')), true);
  assert.equal(isJobLogValidationError(new Error('boom')), false);
  assert.equal(isJobLogValidationError('boom'), false);
});
