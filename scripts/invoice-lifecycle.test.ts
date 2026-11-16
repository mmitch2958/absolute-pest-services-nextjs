import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALLOWED_TRANSITIONS,
  INVOICE_STATUSES,
  InvoiceTransitionError,
  allowedNextStatuses,
  isInvoiceStatus,
  isTerminalStatus,
  isTransitionAllowed,
  normalizeAmount,
  planInvoiceTransition,
  type InvoiceStatus,
} from '../src/lib/invoice-lifecycle';

const statuses = [...INVOICE_STATUSES];

function throwsCode(fn: () => unknown, code: string, status: number) {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof InvoiceTransitionError, 'expected InvoiceTransitionError');
    assert.equal(err.code, code);
    assert.equal(err.status, status);
    assert.ok(err.message.length > 0);
    return err;
  }
  assert.fail(`expected ${code}`);
}

test('every status pair matches the transition table', () => {
  let allowed = 0;
  let denied = 0;

  for (const from of statuses) {
    for (const to of statuses) {
      const expected = ALLOWED_TRANSITIONS[from].includes(to);
      assert.equal(isTransitionAllowed(from, to), expected, `${from} -> ${to}`);

      if (expected) {
        allowed += 1;
        const plan = planInvoiceTransition({ current: from, next: to, voidReason: 'duplicate invoice' });
        assert.equal(plan.from, from);
        assert.equal(plan.to, to);
        assert.equal(plan.unchanged, false);
      } else if (from === to) {
        // Same-status retries are a no-op, not an error.
        const plan = planInvoiceTransition({ current: from, next: to });
        assert.equal(plan.unchanged, true);
        assert.deepEqual(plan.stamps, []);
      } else {
        denied += 1;
        throwsCode(
          () => planInvoiceTransition({ current: from, next: to, voidReason: 'duplicate invoice' }),
          'INVALID_TRANSITION',
          409,
        );
      }
    }
  }

  assert.equal(allowed, 11, 'expected eleven legal transitions');
  assert.equal(denied, 19, 'expected nineteen refused transitions');
});

test('terminal statuses have no exits', () => {
  assert.deepEqual(allowedNextStatuses('paid'), []);
  assert.deepEqual(allowedNextStatuses('void'), []);
  assert.equal(isTerminalStatus('paid'), true);
  assert.equal(isTerminalStatus('void'), true);
  for (const status of ['draft', 'sent', 'viewed', 'overdue'] as InvoiceStatus[]) {
    assert.equal(isTerminalStatus(status), false);
  }
});

test('status timestamps are assigned by target status', () => {
  assert.deepEqual(planInvoiceTransition({ current: 'draft', next: 'sent' }).stamps, ['sent_at']);
  assert.deepEqual(planInvoiceTransition({ current: 'sent', next: 'viewed' }).stamps, ['viewed_at']);
  assert.deepEqual(planInvoiceTransition({ current: 'overdue', next: 'paid' }).stamps, ['paid_at']);
  assert.deepEqual(planInvoiceTransition({ current: 'draft', next: 'void', voidReason: 'test void' }).stamps, []);
  assert.deepEqual(planInvoiceTransition({ current: 'sent', next: 'overdue' }).stamps, []);
});

test('an unknown target status is refused with 400', () => {
  throwsCode(
    () => planInvoiceTransition({ current: 'draft', next: 'cancelled' as InvoiceStatus }),
    'INVALID_STATUS',
    400,
  );
  assert.equal(isInvoiceStatus('cancelled'), false);
  assert.equal(isInvoiceStatus('paid'), true);
  assert.equal(isInvoiceStatus(null), false);
});

test('voiding requires a real reason and stores it trimmed', () => {
  throwsCode(
    () => planInvoiceTransition({ current: 'draft', next: 'void' }),
    'MISSING_VOID_REASON',
    400,
  );
  throwsCode(
    () => planInvoiceTransition({ current: 'draft', next: 'void', voidReason: '   ' }),
    'MISSING_VOID_REASON',
    400,
  );
  throwsCode(
    () => planInvoiceTransition({ current: 'draft', next: 'void', voidReason: 'x'.repeat(501) }),
    'MISSING_VOID_REASON',
    400,
  );

  const plan = planInvoiceTransition({ current: 'draft', next: 'void', voidReason: '  Duplicate of INV-2026-0002  ' });
  assert.equal(plan.voidReason, 'Duplicate of INV-2026-0002');
});

test('payment amounts are normalized and checked', () => {
  assert.equal(normalizeAmount('200'), '200.00');
  assert.equal(normalizeAmount(200.005), '200.01');
  assert.equal(normalizeAmount(''), null);
  assert.equal(normalizeAmount('abc'), null);

  const paid = planInvoiceTransition({ current: 'sent', next: 'paid', paymentAmount: '199.5', total: '200.00' });
  assert.equal(paid.paymentAmount, '199.50');

  throwsCode(
    () => planInvoiceTransition({ current: 'sent', next: 'paid', paymentAmount: '200.01', total: '200.00' }),
    'PAYMENT_EXCEEDS_TOTAL',
    400,
  );
  throwsCode(
    () => planInvoiceTransition({ current: 'sent', next: 'paid', paymentAmount: '-1' }),
    'INVALID_PAYMENT_AMOUNT',
    400,
  );
  throwsCode(
    () => planInvoiceTransition({ current: 'sent', next: 'paid', paymentAmount: 'nope' }),
    'INVALID_PAYMENT_AMOUNT',
    400,
  );
});

test('a paid invoice cannot go back to sent or be voided', () => {
  throwsCode(() => planInvoiceTransition({ current: 'paid', next: 'sent' }), 'INVALID_TRANSITION', 409);
  throwsCode(
    () => planInvoiceTransition({ current: 'paid', next: 'void', voidReason: 'mistake' }),
    'INVALID_TRANSITION',
    409,
  );
});
