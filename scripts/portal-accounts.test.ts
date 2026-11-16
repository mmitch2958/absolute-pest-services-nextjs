import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MAX_EMAIL_LENGTH,
  MAX_NAME_LENGTH,
  generateTemporaryPassword,
  isValidPortalEmail,
  normalizePortalEmail,
  portalAccountRefusal,
  validatePortalAccountInput,
  validatePortalLoginInput,
} from '../src/lib/portal-accounts';
import {
  createLoginAttemptTracker,
  loginAttemptKey,
  requestIp,
} from '../src/lib/portal-login-throttle';

// ---------------------------------------------------------------------------
// Account input
// ---------------------------------------------------------------------------

const validAccount = {
  email: '  Customer@Example.COM ',
  firstName: ' Dana ',
  lastName: ' Whitfield ',
  phone: '412-555-0100',
  clientId: 42,
};

test('a complete account form normalizes email and names', () => {
  const result = validatePortalAccountInput(validAccount);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.email, 'customer@example.com');
  assert.equal(result.value.firstName, 'Dana');
  assert.equal(result.value.lastName, 'Whitfield');
  assert.equal(result.value.phone, '412-555-0100');
  assert.equal(result.value.clientId, 42);
});

test('the client id may arrive as a numeric string from a form', () => {
  const result = validatePortalAccountInput({ ...validAccount, clientId: '42' });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.clientId, 42);
});

test('a missing client record is refused', () => {
  const result = validatePortalAccountInput({ ...validAccount, clientId: undefined });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.field, 'clientId');
});

test('client id zero, negative, fractional and text are refused', () => {
  for (const clientId of [0, -3, 4.5, 'abc', '4.5', null]) {
    const result = validatePortalAccountInput({ ...validAccount, clientId });
    assert.equal(result.ok, false, `clientId ${String(clientId)}`);
  }
});

test('email is required and must look like an address', () => {
  for (const email of ['', '   ', 'not-an-email', 'a@b', 'a b@example.com']) {
    const result = validatePortalAccountInput({ ...validAccount, email });
    assert.equal(result.ok, false, `email ${JSON.stringify(email)}`);
  }
});

test('an over-long email is refused', () => {
  const email = `${'a'.repeat(MAX_EMAIL_LENGTH)}@example.com`;
  const result = validatePortalAccountInput({ ...validAccount, email });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.field, 'email');
});

test('first and last name are required and capped', () => {
  for (const field of ['firstName', 'lastName'] as const) {
    const missing = validatePortalAccountInput({ ...validAccount, [field]: '   ' });
    assert.equal(missing.ok, false, `${field} empty`);

    const long = validatePortalAccountInput({
      ...validAccount,
      [field]: 'x'.repeat(MAX_NAME_LENGTH + 1),
    });
    assert.equal(long.ok, false, `${field} long`);
    if (long.ok) return;
    assert.equal(long.field, field);
  }
});

test('phone is optional but capped', () => {
  const missing = validatePortalAccountInput({ ...validAccount, phone: undefined });
  assert.equal(missing.ok, true);
  if (!missing.ok) return;
  assert.equal(missing.value.phone, null);

  const long = validatePortalAccountInput({ ...validAccount, phone: '1'.repeat(41) });
  assert.equal(long.ok, false);
  if (long.ok) return;
  assert.equal(long.field, 'phone');
});

test('non-object payloads are refused', () => {
  for (const body of [null, undefined, 'text', 7, []]) {
    const result = validatePortalAccountInput(body);
    assert.equal(result.ok, false);
  }
});

test('email normalization and format helpers agree', () => {
  assert.equal(normalizePortalEmail(' A@B.CO '), 'a@b.co');
  assert.equal(isValidPortalEmail('a@b.co'), true);
  assert.equal(isValidPortalEmail('a@b'), false);
  assert.equal(isValidPortalEmail(''), false);
});

// ---------------------------------------------------------------------------
// Login input
// ---------------------------------------------------------------------------

test('login requires both fields', () => {
  assert.equal(validatePortalLoginInput({ email: 'a@b.co' }).ok, false);
  assert.equal(validatePortalLoginInput({ password: 'secret' }).ok, false);
  assert.equal(validatePortalLoginInput(null).ok, false);
});

test('login lowercases the email and keeps the password verbatim', () => {
  const result = validatePortalLoginInput({ email: ' A@B.CO ', password: 'Pa ss word ' });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.value.email, 'a@b.co');
  assert.equal(result.value.password, 'Pa ss word ');
});

test('login refuses an over-long password instead of letting bcrypt truncate it', () => {
  const result = validatePortalLoginInput({ email: 'a@b.co', password: 'x'.repeat(201) });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.field, 'password');
});

// ---------------------------------------------------------------------------
// Account policy
// ---------------------------------------------------------------------------

test('a customer account may sign in', () => {
  assert.equal(portalAccountRefusal({ role: 'user', isActive: true }), null);
});

test('an inactive account is refused with a clear message', () => {
  const reason = portalAccountRefusal({ role: 'user', isActive: false });
  assert.ok(reason && reason.includes('inactive'));
});

test('a staff account cannot use the customer portal', () => {
  const reason = portalAccountRefusal({ role: 'admin', isActive: true });
  assert.ok(reason && reason.toLowerCase().includes('cannot use'));
});

// ---------------------------------------------------------------------------
// Temporary password
// ---------------------------------------------------------------------------

test('a temporary password is URL-safe and long enough', () => {
  const password = generateTemporaryPassword();
  assert.equal(password.length, 16);
  assert.match(password, /^[A-Za-z0-9_-]+$/);
});

test('temporary passwords differ between calls', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i += 1) seen.add(generateTemporaryPassword());
  assert.equal(seen.size, 200);
});

// ---------------------------------------------------------------------------
// Login throttle
// ---------------------------------------------------------------------------

test('five failures block the key for the rest of the window', () => {
  let now = 1_000_000;
  const tracker = createLoginAttemptTracker({ maxAttempts: 5, windowMs: 60_000, now: () => now });
  const key = loginAttemptKey('1.2.3.4', 'a@b.co');

  for (let i = 0; i < 4; i += 1) tracker.recordFailure(key);
  assert.equal(tracker.isBlocked(key), false);

  tracker.recordFailure(key);
  assert.equal(tracker.isBlocked(key), true);
  assert.equal(tracker.retryAfterSeconds(key), 60);

  now += 60_001;
  assert.equal(tracker.isBlocked(key), false);
  assert.equal(tracker.retryAfterSeconds(key), 0);
});

test('a successful sign-in clears the failures for that key', () => {
  const tracker = createLoginAttemptTracker({ maxAttempts: 3, windowMs: 60_000 });
  const key = loginAttemptKey('1.2.3.4', 'a@b.co');
  tracker.recordFailure(key);
  tracker.recordFailure(key);
  tracker.clear(key);
  assert.equal(tracker.isBlocked(key), false);
});

test('one account being blocked does not block another', () => {
  const now = 0;
  const tracker = createLoginAttemptTracker({ maxAttempts: 2, windowMs: 60_000, now: () => now });
  const blocked = loginAttemptKey('1.2.3.4', 'a@b.co');
  const other = loginAttemptKey('1.2.3.4', 'c@d.co');

  tracker.recordFailure(blocked);
  tracker.recordFailure(blocked);
  assert.equal(tracker.isBlocked(blocked), true);
  assert.equal(tracker.isBlocked(other), false);
});

test('the client address comes from the first forwarded hop', () => {
  assert.equal(requestIp({ get: () => '203.0.113.9, 10.0.0.1' }), '203.0.113.9');
  assert.equal(requestIp({ get: (name) => (name === 'x-real-ip' ? '198.51.100.7' : null) }), '198.51.100.7');
  assert.equal(requestIp({ get: () => null }), 'unknown');
});
