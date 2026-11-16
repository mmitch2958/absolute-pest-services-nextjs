import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  earliestAppointmentDate,
  formatPortalDate,
  formatPortalMoney,
  hasOpenDuplicateRequest,
  invoiceBalance,
  isPortalVisibleInvoice,
  isValidIsoDay,
  sortInvoicesForPortal,
  statusLabel,
  validateAppointmentInput,
  validateProfileInput,
  validateServiceRequestInput,
} from '../src/lib/portal-requests';

// ---------------------------------------------------------------------------
// Calendar rules
// ---------------------------------------------------------------------------

test('the earliest request date is tomorrow in business time', () => {
  // 04:13 on Nov 16 in New York is 09:13 UTC.
  assert.equal(earliestAppointmentDate(new Date('2026-11-16T09:13:00Z')), '2026-11-17');
});

test('a late evening request still uses the New York calendar day', () => {
  // 23:30 on Nov 16 in New York is already Nov 17 in UTC.
  assert.equal(earliestAppointmentDate(new Date('2026-11-17T04:30:00Z')), '2026-11-17');
});

test('the earliest request date is correct across a DST change', () => {
  // Mar 9 2026, 00:30 EDT (UTC-4) — clocks moved forward the day before.
  assert.equal(earliestAppointmentDate(new Date('2026-03-09T04:30:00Z')), '2026-03-10');
  // Nov 1 2026, 23:30 EST — clocks moved back that morning.
  assert.equal(earliestAppointmentDate(new Date('2026-11-02T04:30:00Z')), '2026-11-02');
});

test('month and year boundaries roll over correctly', () => {
  assert.equal(earliestAppointmentDate(new Date('2026-12-31T17:00:00Z')), '2027-01-01');
  assert.equal(earliestAppointmentDate(new Date('2026-02-28T17:00:00Z')), '2026-03-01');
  assert.equal(earliestAppointmentDate(new Date('2024-02-28T17:00:00Z')), '2024-02-29');
});

test('only real calendar days are accepted', () => {
  assert.equal(isValidIsoDay('2026-11-17'), true);
  assert.equal(isValidIsoDay('2024-02-29'), true);
  assert.equal(isValidIsoDay('2026-02-30'), false);
  assert.equal(isValidIsoDay('2026-13-01'), false);
  assert.equal(isValidIsoDay('2026-11-00'), false);
  assert.equal(isValidIsoDay('11/17/2026'), false);
  assert.equal(isValidIsoDay(''), false);
});

// ---------------------------------------------------------------------------
// Appointment input
// ---------------------------------------------------------------------------

const validAppointment = {
  serviceType: 'General Pest Control',
  preferredDate: '2026-11-17',
  preferredTime: '8:00 AM - 10:00 AM',
  urgency: 'Medium',
  address: '  123 Main Street  ',
  city: ' West Chester ',
  message: '  Ants in the   kitchen ',
};

const NOW = new Date('2026-11-16T09:13:00Z');

test('a complete appointment request is normalized', () => {
  const result = validateAppointmentInput(validAppointment, NOW);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.serviceType, 'General Pest Control');
  assert.equal(result.value.preferredDate, '2026-11-17');
  assert.equal(result.value.urgency, 'medium');
  assert.equal(result.value.address, '123 Main Street');
  assert.equal(result.value.city, 'West Chester');
  assert.equal(result.value.message, 'Ants in the kitchen');
});

test('an appointment for today or the past is refused', () => {
  const today = validateAppointmentInput({ ...validAppointment, preferredDate: '2026-11-16' }, NOW);
  assert.equal(today.ok, false);
  if (!today.ok) {
    assert.equal(today.field, 'preferredDate');
    assert.match(today.error, /at least one day in advance/);
  }

  const past = validateAppointmentInput({ ...validAppointment, preferredDate: '2026-10-01' }, NOW);
  assert.equal(past.ok, false);
});

test('one day ahead is accepted even later the same evening', () => {
  const lateNow = new Date('2026-11-17T04:30:00Z');
  const result = validateAppointmentInput(
    { ...validAppointment, preferredDate: '2026-11-17' },
    lateNow,
  );
  // The New York day is still Nov 16, so Nov 17 is tomorrow and allowed.
  assert.equal(result.ok, true);
});

test('an impossible date is refused before any write', () => {
  const result = validateAppointmentInput({ ...validAppointment, preferredDate: '2026-02-30' }, NOW);
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.field, 'preferredDate');
});

test('unknown services and time windows are refused', () => {
  const service = validateAppointmentInput({ ...validAppointment, serviceType: 'Free service' }, NOW);
  assert.equal(service.ok, false);
  if (!service.ok) assert.equal(service.field, 'serviceType');

  const time = validateAppointmentInput({ ...validAppointment, preferredTime: 'Midnight' }, NOW);
  assert.equal(time.ok, false);
  if (!time.ok) assert.equal(time.field, 'preferredTime');

  const urgency = validateAppointmentInput({ ...validAppointment, urgency: 'whenever' }, NOW);
  assert.equal(urgency.ok, false);
  if (!urgency.ok) assert.equal(urgency.field, 'urgency');
});

test('required appointment fields are enforced', () => {
  for (const field of ['serviceType', 'preferredDate', 'preferredTime', 'urgency', 'address', 'city']) {
    const result = validateAppointmentInput({ ...validAppointment, [field]: '   ' }, NOW);
    assert.equal(result.ok, false, `${field} should be required`);
    if (!result.ok) assert.equal(result.field, field);
  }
});

test('an over-long address is refused and a blank message becomes null', () => {
  const long = validateAppointmentInput(
    { ...validAppointment, address: 'x'.repeat(301) },
    NOW,
  );
  assert.equal(long.ok, false);
  if (!long.ok) assert.equal(long.field, 'address');

  const blank = validateAppointmentInput({ ...validAppointment, message: '   ' }, NOW);
  assert.equal(blank.ok, true);
  if (blank.ok) assert.equal(blank.value.message, null);
});

// ---------------------------------------------------------------------------
// Service request input
// ---------------------------------------------------------------------------

const validRequest = {
  serviceType: 'General Pest Control',
  description: 'Ants are coming through the kitchen wall every morning.',
  address: '123 Main Street',
  city: 'West Chester',
  priority: 'High',
};

test('a complete service request is normalized', () => {
  const result = validateServiceRequestInput(validRequest);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.priority, 'high');
  assert.equal(result.value.address, '123 Main Street');
});

test('a short description and an unknown priority are refused', () => {
  const short = validateServiceRequestInput({ ...validRequest, description: 'ants' });
  assert.equal(short.ok, false);
  if (!short.ok) assert.equal(short.field, 'description');

  const priority = validateServiceRequestInput({ ...validRequest, priority: 'yesterday' });
  assert.equal(priority.ok, false);
  if (!priority.ok) assert.equal(priority.field, 'priority');
});

test('service request fields are required', () => {
  for (const field of ['serviceType', 'description', 'address', 'city', 'priority']) {
    const result = validateServiceRequestInput({ ...validRequest, [field]: '' });
    assert.equal(result.ok, false, `${field} should be required`);
    if (!result.ok) assert.equal(result.field, field);
  }
});

test('duplicate detection ignores case, spacing and closed requests', () => {
  const existing = [
    { serviceType: 'General Pest Control', address: '123  Main Street', status: 'pending' },
    { serviceType: 'Rodent Control', address: '9 Oak Ave', status: 'completed' },
  ];

  assert.equal(
    hasOpenDuplicateRequest(existing, { serviceType: ' general pest control ', address: '123 Main Street' }),
    true,
  );
  assert.equal(
    hasOpenDuplicateRequest(existing, { serviceType: 'Rodent Control', address: '9 Oak Ave' }),
    false,
  );
  assert.equal(
    hasOpenDuplicateRequest(existing, { serviceType: 'Bat Removal', address: '123 Main Street' }),
    false,
  );
});

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

test('draft and void invoices are hidden from the customer', () => {
  assert.equal(isPortalVisibleInvoice('sent'), true);
  assert.equal(isPortalVisibleInvoice('paid'), true);
  assert.equal(isPortalVisibleInvoice('overdue'), true);
  assert.equal(isPortalVisibleInvoice('draft'), false);
  assert.equal(isPortalVisibleInvoice('void'), false);
  assert.equal(isPortalVisibleInvoice(' VOID '), false);
});

test('invoices sort overdue, then unpaid by due date, then paid', () => {
  const invoices = [
    { id: 1, status: 'paid', dueDate: '2026-01-01', issueDate: '2026-01-01' },
    { id: 2, status: 'sent', dueDate: '2026-12-01', issueDate: '2026-11-01' },
    { id: 3, status: 'overdue', dueDate: '2026-10-01', issueDate: '2026-09-01' },
    { id: 4, status: 'viewed', dueDate: '2026-11-20', issueDate: '2026-10-20' },
  ];
  const sorted = sortInvoicesForPortal(invoices);
  assert.deepEqual(sorted.map((invoice) => invoice.id), [3, 4, 2, 1]);
  // The input keeps its original order.
  assert.deepEqual(invoices.map((invoice) => invoice.id), [1, 2, 3, 4]);
});

test('the balance counts only unpaid, customer-visible invoices', () => {
  const balance = invoiceBalance([
    { status: 'sent', total: '120.10' },
    { status: 'viewed', total: '79.90' },
    { status: 'paid', total: '500.00' },
    { status: 'void', total: '999.00' },
    { status: 'draft', total: '999.00' },
  ]);
  assert.equal(balance.outstanding, '200.00');
  assert.equal(balance.hasOverdue, false);
});

test('an overdue invoice raises the overdue flag', () => {
  const balance = invoiceBalance([{ status: 'overdue', total: '45' }]);
  assert.equal(balance.outstanding, '45.00');
  assert.equal(balance.hasOverdue, true);
});

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

test('profile names are required and optional fields can be cleared', () => {
  const missing = validateProfileInput({ firstName: ' ', lastName: 'Whitfield' });
  assert.equal(missing.ok, false);
  if (!missing.ok) assert.equal(missing.field, 'firstName');

  const cleared = validateProfileInput({
    firstName: ' Dana ',
    lastName: ' Whitfield ',
    phone: '',
    address: '',
  });
  assert.equal(cleared.ok, true);
  if (cleared.ok) {
    assert.equal(cleared.value.firstName, 'Dana');
    assert.equal(cleared.value.phone, null);
    assert.equal(cleared.value.address, null);
  }
});

test('an over-long phone number is refused', () => {
  const result = validateProfileInput({
    firstName: 'Dana',
    lastName: 'Whitfield',
    phone: '1'.repeat(41),
  });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.field, 'phone');
});

// ---------------------------------------------------------------------------
// Display helpers
// ---------------------------------------------------------------------------

test('money and dates render safely', () => {
  assert.equal(formatPortalMoney('1234.5'), '$1,234.50');
  assert.equal(formatPortalMoney(null), '—');
  assert.equal(formatPortalMoney('not a number'), '—');
  assert.equal(formatPortalDate(null), '—');
  assert.equal(formatPortalDate('not a date'), '—');
  assert.equal(formatPortalDate('2026-11-17T15:00:00Z'), 'Nov 17, 2026');
});

test('status labels are human-readable and pass through unknown values', () => {
  assert.equal(statusLabel('in-progress'), 'In progress');
  assert.equal(statusLabel('PAID'), 'Paid');
  assert.equal(statusLabel('waiting'), 'waiting');
});
