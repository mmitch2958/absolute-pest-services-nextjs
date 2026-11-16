import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SYNC_BATCH,
  createQueueRecord,
  isCalendarDate,
  isDueForSync,
  isOwnedBy,
  isValidLocalId,
  jobDateToIso,
  needsAdminReview,
  normalizeAmount,
  parseClientTimestamp,
  retryDelayMs,
  summarizeQueue,
  validateJobLogDraft,
  type NormalizedJobLog,
  type QueuedJobLog,
} from '../src/lib/offline-queue';
import { syncQueuedJobLogs, type SyncResponse, type SyncStore } from '../src/lib/offline-sync';

const NOW = Date.parse('2026-11-16T12:00:00.000Z');

const validDraft = {
  customerName: '  Dana Reed ',
  clientId: 12,
  siteLocation: 'Main House',
  siteAddress: '1 Oak St',
  servicedArea: 'Kitchen',
  workPerformed: 'Treated baseboards and cracks.',
  jobDate: '2026-11-15',
  serviceRateId: 3,
  amount: '$250.5',
  materials: [{ type: 'product', productName: 'Termidor SC', volume: 2, unit: 'oz' }],
  propertyType: 'commercial',
  isNewCustomer: false,
};

function normalized(overrides: Record<string, unknown> = {}): NormalizedJobLog {
  const result = validateJobLogDraft({ ...validDraft, ...overrides });
  assert.ok(result.ok, 'expected the draft to validate');
  return result.value;
}

function record(localId: string, overrides: Partial<QueuedJobLog> = {}): QueuedJobLog {
  return {
    ...createQueueRecord(localId, normalized(), '2026-11-16T11:00:00.000Z'),
    ...overrides,
  };
}

class FakeStore implements SyncStore {
  records = new Map<string, QueuedJobLog>();
  removed: string[] = [];
  failures: Array<{ localId: string; error: string; at: string }> = [];

  constructor(records: QueuedJobLog[] = []) {
    for (const item of records) this.records.set(item.localId, item);
  }

  async listDue(nowMs: number, limit: number): Promise<QueuedJobLog[]> {
    return [...this.records.values()]
      .filter((item) => isDueForSync(item, nowMs))
      .slice(0, limit);
  }

  async count(): Promise<number> {
    return this.records.size;
  }

  async remove(localId: string): Promise<void> {
    this.records.delete(localId);
    this.removed.push(localId);
  }

  async markFailed(localId: string, error: string, nowIso: string): Promise<void> {
    const item = this.records.get(localId);
    if (!item) return;
    this.records.set(localId, {
      ...item,
      status: 'failed',
      attempts: item.attempts + 1,
      lastAttemptAt: nowIso,
      lastError: error,
    });
    this.failures.push({ localId, error, at: nowIso });
  }
}

function jsonResponse(body: unknown, status = 200): SyncResponse {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function recordingFetch(response: SyncResponse | (() => Promise<SyncResponse>)) {
  const calls: Array<{ url: string; entries: Array<{ localId: string; clientCreatedAt: string; payload: unknown }> }> = [];
  const fetchImpl = async (url: string, init: { body: string }) => {
    calls.push({ url, entries: JSON.parse(init.body).entries });
    return typeof response === 'function' ? response() : response;
  };
  return { calls, fetchImpl };
}

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

test('validateJobLogDraft normalizes text, amount and property type', () => {
  const result = validateJobLogDraft(validDraft);
  assert.ok(result.ok);
  assert.equal(result.value.customerName, 'Dana Reed');
  assert.equal(result.value.amount, '250.50');
  assert.equal(result.value.propertyType, 'commercial');
  assert.equal(result.value.clientId, 12);
  assert.equal(result.value.materials?.length, 1);
});

test('validateJobLogDraft rejects each required field with a field name', () => {
  const cases: Array<[string, Record<string, unknown>, string]> = [
    ['customerName', { customerName: '   ' }, 'customerName'],
    ['siteLocation', { siteLocation: '' }, 'siteLocation'],
    ['servicedArea', { servicedArea: null }, 'servicedArea'],
    ['workPerformed', { workPerformed: '' }, 'workPerformed'],
  ];
  for (const [name, patch, field] of cases) {
    const result = validateJobLogDraft({ ...validDraft, ...patch });
    assert.equal(result.ok, false, `${name} should fail`);
    if (!result.ok) {
      assert.equal(result.issue.field, field);
      assert.ok(result.issue.message.length > 0);
    }
  }
});

test('validateJobLogDraft refuses an impossible calendar day', () => {
  const result = validateJobLogDraft({ ...validDraft, jobDate: '2026-02-30' });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.issue.field, 'jobDate');
});

test('validateJobLogDraft refuses an empty or malformed amount', () => {
  for (const amount of ['', '   ', '12.345', '-5', 'abc', null, undefined]) {
    const result = validateJobLogDraft({ ...validDraft, amount });
    assert.equal(result.ok, false, `amount ${String(amount)} should fail`);
  }
  const zero = validateJobLogDraft({ ...validDraft, amount: 0 });
  assert.ok(zero.ok);
  assert.equal(zero.value.amount, '0.00');
});

test('validateJobLogDraft requires an address for a new customer', () => {
  const result = validateJobLogDraft({ ...validDraft, isNewCustomer: true });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.issue.field, 'newCustomerAddress');

  const withAddress = validateJobLogDraft({
    ...validDraft,
    isNewCustomer: true,
    newCustomerAddress: '9 Pine Rd',
  });
  assert.ok(withAddress.ok);
  assert.equal(withAddress.value.newCustomerAddress, '9 Pine Rd');
});

test('validateJobLogDraft refuses oversized text', () => {
  const result = validateJobLogDraft({ ...validDraft, workPerformed: 'x'.repeat(5001) });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.issue.field, 'workPerformed');
});

test('validateJobLogDraft refuses a non-object payload', () => {
  for (const value of [null, 'text', 42, []]) {
    assert.equal(validateJobLogDraft(value).ok, false);
  }
});

test('calendar and amount helpers keep their contract', () => {
  assert.equal(isCalendarDate('2026-11-16'), true);
  assert.equal(isCalendarDate('2026-11-31'), false);
  assert.equal(isCalendarDate('2026-1-6'), false);
  assert.equal(jobDateToIso('2026-11-16'), '2026-11-16T00:00:00.000Z');
  assert.equal(normalizeAmount('200'), '200.00');
  assert.equal(normalizeAmount(200.5), '200.50');
  assert.equal(normalizeAmount('0.07'), '0.07');
});

test('a queued record only sends for the technician who wrote it', () => {
  const mine = { ...record('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), employeeId: 7 };
  const other = { ...record('4f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), employeeId: 9 };
  assert.equal(isOwnedBy(mine, 7), true);
  assert.equal(isOwnedBy(other, 7), false);
  assert.equal(isOwnedBy(other, 9), true);
  assert.equal(isOwnedBy({ ...mine, employeeId: null }, 7), false);
  assert.equal(isOwnedBy(mine, null), false);
  assert.equal(createQueueRecord('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', normalized(), '2026-11-16T11:00:00.000Z', 7).employeeId, 7);
});

test('local ids accept UUIDs and refuse junk', () => {
  assert.equal(isValidLocalId('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'), true);
  assert.equal(isValidLocalId('loc-abc12345'), true);
  assert.equal(isValidLocalId('short'), false);
  assert.equal(isValidLocalId('has space here'), false);
  assert.equal(isValidLocalId(42), false);
});

test('client timestamp parsing returns ISO or null', () => {
  assert.equal(parseClientTimestamp('2026-11-16T11:00:00Z'), '2026-11-16T11:00:00.000Z');
  assert.equal(parseClientTimestamp('not a date'), null);
  assert.equal(parseClientTimestamp(undefined), null);
});

// ---------------------------------------------------------------------------
// Batching rules
// ---------------------------------------------------------------------------

test('retry delay grows and caps at five minutes', () => {
  assert.equal(retryDelayMs(0), 0);
  assert.equal(retryDelayMs(2), 10_000);
  assert.equal(retryDelayMs(6), 160_000);
  assert.equal(retryDelayMs(50), 5 * 60 * 1000);
});

test('isDueForSync honours the backoff window', () => {
  const fresh = record('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d');
  assert.equal(isDueForSync(fresh, NOW), true);

  const justFailed = { ...fresh, attempts: 2, lastAttemptAt: new Date(NOW - 3_000).toISOString() };
  assert.equal(isDueForSync(justFailed, NOW), false);

  const waited = { ...fresh, attempts: 2, lastAttemptAt: new Date(NOW - 30_000).toISOString() };
  assert.equal(isDueForSync(waited, NOW), true);
});

test('needsAdminReview flags a 48 hour clock difference or a bad timestamp', () => {
  const fortySevenHours = new Date(NOW - 47 * 60 * 60 * 1000).toISOString();
  const fortyNineHours = new Date(NOW - 49 * 60 * 60 * 1000).toISOString();
  const future = new Date(NOW + 49 * 60 * 60 * 1000).toISOString();
  assert.equal(needsAdminReview(fortySevenHours, NOW), false);
  assert.equal(needsAdminReview(fortyNineHours, NOW), true);
  assert.equal(needsAdminReview(future, NOW), true);
  assert.equal(needsAdminReview(null, NOW), true);
  assert.equal(needsAdminReview('garbage', NOW), true);
});

test('summarizeQueue counts statuses and the next retry time', () => {
  const records = [
    record('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', {
      attempts: 1,
      lastAttemptAt: new Date(NOW - 1_000).toISOString(),
      status: 'failed',
      createdAt: '2026-11-16T10:00:00.000Z',
    }),
    record('4f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', { createdAt: '2026-11-16T09:00:00.000Z' }),
  ];
  const summary = summarizeQueue(records, NOW);
  assert.equal(summary.total, 2);
  assert.equal(summary.pending, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.oldestCreatedAt, '2026-11-16T09:00:00.000Z');
  assert.equal(summary.nextRetryAt, new Date(NOW - 1_000 + 5_000).toISOString());
});

// ---------------------------------------------------------------------------
// Sync engine
// ---------------------------------------------------------------------------

test('sync sends the queue and removes created and duplicate entries', async () => {
  const store = new FakeStore([
    record('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'),
    record('4f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'),
  ]);
  const { calls, fetchImpl } = recordingFetch(
    jsonResponse({
      success: true,
      results: [
        { localId: '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', status: 'created', id: 91 },
        { localId: '4f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', status: 'duplicate', id: 90 },
      ],
    }),
  );

  const summary = await syncQueuedJobLogs({ store, fetchImpl, nowMs: NOW });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, '/api/field/sync');
  assert.equal(calls[0].entries.length, 2);
  assert.equal(summary.created, 1);
  assert.equal(summary.duplicate, 1);
  assert.equal(summary.failed, 0);
  assert.equal(summary.remaining, 0);
  assert.equal(store.records.size, 0);
});

test('the request body carries the idempotency fields the server needs', async () => {
  const store = new FakeStore([record('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d')]);
  const { calls, fetchImpl } = recordingFetch(
    jsonResponse({ results: [{ localId: '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', status: 'created' }] }),
  );

  await syncQueuedJobLogs({ store, fetchImpl, nowMs: NOW });
  const entry = calls[0].entries[0];
  assert.equal(entry.localId, '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d');
  assert.equal(entry.clientCreatedAt, '2026-11-16T11:00:00.000Z');
  assert.deepEqual(entry.payload, normalized());
});

test('a refused entry stays queued with its message and attempt count', async () => {
  const localId = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const store = new FakeStore([record(localId)]);
  const { fetchImpl } = recordingFetch(
    jsonResponse({ results: [{ localId, status: 'failed', message: 'Amount is required.' }] }),
  );

  const summary = await syncQueuedJobLogs({ store, fetchImpl, nowMs: NOW });
  assert.equal(summary.failed, 1);
  assert.equal(summary.remaining, 1);
  assert.deepEqual(summary.errors, ['Amount is required.']);
  const kept = store.records.get(localId);
  assert.ok(kept);
  assert.equal(kept.status, 'failed');
  assert.equal(kept.attempts, 1);
  assert.equal(kept.lastError, 'Amount is required.');
  assert.equal(kept.payload.amount, '250.50');
});

test('a network failure keeps every record and does not throw', async () => {
  const store = new FakeStore([
    record('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'),
    record('4f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'),
  ]);
  const summary = await syncQueuedJobLogs({
    store,
    nowMs: NOW,
    fetchImpl: async () => {
      throw new TypeError('fetch failed');
    },
  });

  assert.equal(summary.failed, 2);
  assert.equal(summary.remaining, 2);
  assert.equal(store.records.size, 2);
  for (const item of store.records.values()) {
    assert.equal(item.status, 'failed');
    assert.equal(item.attempts, 1);
  }
});

test('an unauthorised response stops the run and marks the batch', async () => {
  const store = new FakeStore([record('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d')]);
  const { fetchImpl } = recordingFetch(jsonResponse({ message: 'Unauthorized' }, 401));

  const summary = await syncQueuedJobLogs({ store, fetchImpl, nowMs: NOW });
  assert.equal(summary.failed, 1);
  assert.match(summary.errors[0], /HTTP 401/);
  assert.equal(store.records.get('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d')?.lastError, 'http_401');
});

test('an unreadable answer marks the batch instead of dropping it', async () => {
  const store = new FakeStore([record('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d')]);
  const { fetchImpl } = recordingFetch(jsonResponse({ success: true }));

  const summary = await syncQueuedJobLogs({ store, fetchImpl, nowMs: NOW });
  assert.equal(summary.failed, 1);
  assert.equal(store.records.size, 1);
  assert.equal(store.records.get('3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d')?.lastError, 'invalid_response');
});

test('a missing result for one entry does not remove it', async () => {
  const keptId = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const doneId = '4f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const store = new FakeStore([record(keptId), record(doneId)]);
  const { fetchImpl } = recordingFetch(
    jsonResponse({ results: [{ localId: doneId, status: 'created', id: 5 }] }),
  );

  const summary = await syncQueuedJobLogs({ store, fetchImpl, nowMs: NOW });
  assert.equal(summary.created, 1);
  assert.equal(summary.failed, 1);
  assert.equal(store.records.has(doneId), false);
  assert.equal(store.records.get(keptId)?.lastError, 'missing_result');
});

test('an empty queue makes no request', async () => {
  const store = new FakeStore();
  const { calls, fetchImpl } = recordingFetch(jsonResponse({ results: [] }));

  const summary = await syncQueuedJobLogs({ store, fetchImpl, nowMs: NOW });
  assert.equal(calls.length, 0);
  assert.equal(summary.attempted, 0);
  assert.equal(summary.remaining, 0);
});

test('the queue drains in batches of at most MAX_SYNC_BATCH', async () => {
  const records = Array.from({ length: MAX_SYNC_BATCH + 5 }, (_, index) =>
    record(`batch-${String(index).padStart(3, '0')}-id`),
  );
  const store = new FakeStore(records);
  const sizes: number[] = [];
  const fetchImpl = async (_url: string, init: { body: string }) => {
    const entries = JSON.parse(init.body).entries as Array<{ localId: string }>;
    sizes.push(entries.length);
    return jsonResponse({
      results: entries.map((entry) => ({ localId: entry.localId, status: 'created', id: 1 })),
    });
  };

  const summary = await syncQueuedJobLogs({ store, fetchImpl, nowMs: NOW });
  assert.deepEqual(sizes, [MAX_SYNC_BATCH, 5]);
  assert.equal(summary.created, MAX_SYNC_BATCH + 5);
  assert.equal(store.records.size, 0);
});

test('a permanently failing batch stops after one round', async () => {
  const localId = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const store = new FakeStore([record(localId)]);
  const { calls, fetchImpl } = recordingFetch(
    jsonResponse({ results: [{ localId, status: 'failed', message: 'Nope.' }] }),
  );

  const summary = await syncQueuedJobLogs({ store, fetchImpl, nowMs: NOW });
  assert.equal(calls.length, 1);
  assert.equal(summary.failed, 1);
  assert.equal(summary.remaining, 1);
});

test('unknown local ids in the answer are ignored', async () => {
  const localId = '3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
  const store = new FakeStore([record(localId)]);
  const { fetchImpl } = recordingFetch(
    jsonResponse({
      results: [
        { localId, status: 'created', id: 7 },
        { localId: 'ffffffff-ffff-4fff-8fff-ffffffffffff', status: 'failed', message: 'ghost' },
      ],
    }),
  );

  const summary = await syncQueuedJobLogs({ store, fetchImpl, nowMs: NOW });
  assert.equal(summary.created, 1);
  assert.equal(summary.failed, 0);
  assert.equal(store.records.size, 0);
});
