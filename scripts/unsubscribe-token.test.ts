import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createUnsubscribeToken,
  normalizeEmail,
  unsubscribeSecret,
  verifyUnsubscribeToken,
} from '../src/lib/unsubscribe-token.ts';

const SECRET = 'test-secret-value-with-enough-length';
const NOW = new Date('2026-11-16T12:00:00.000Z');

test('a signed token round-trips to the normalised address', () => {
  const token = createUnsubscribeToken('  Customer@Example.COM ', SECRET, 90, NOW);
  assert.ok(token);
  assert.equal(verifyUnsubscribeToken(token, SECRET, NOW), 'customer@example.com');
});

test('a token from another secret is rejected', () => {
  const token = createUnsubscribeToken('customer@example.com', SECRET, 90, NOW);
  assert.ok(token);
  assert.equal(verifyUnsubscribeToken(token, 'a-different-secret', NOW), null);
});

test('a tampered payload is rejected', () => {
  const token = createUnsubscribeToken('customer@example.com', SECRET, 90, NOW);
  assert.ok(token);
  const [payload, signature] = token.split('.');
  const forged = Buffer.from(
    JSON.stringify({ email: 'attacker@example.com', exp: NOW.getTime() + 1000 }),
    'utf8',
  ).toString('base64url');
  assert.notEqual(payload, forged);
  assert.equal(verifyUnsubscribeToken(`${forged}.${signature}`, SECRET, NOW), null);
});

test('an expired token is rejected', () => {
  const token = createUnsubscribeToken('customer@example.com', SECRET, 1, NOW);
  assert.ok(token);
  const later = new Date(NOW.getTime() + 2 * 24 * 60 * 60 * 1000);
  assert.equal(verifyUnsubscribeToken(token, SECRET, later), null);
});

test('malformed tokens are rejected without throwing', () => {
  for (const value of ['', '.', 'a.b.c', 'not-a-token', '.c2ln', 'c2ln.']) {
    assert.equal(verifyUnsubscribeToken(value, SECRET, NOW), null);
  }
  assert.equal(verifyUnsubscribeToken('abc.def', '', NOW), null);
});

test('no token is produced without an address or secret', () => {
  assert.equal(createUnsubscribeToken('', SECRET, 90, NOW), null);
  assert.equal(createUnsubscribeToken('customer@example.com', '', 90, NOW), null);
});

test('the signing secret prefers UNSUBSCRIBE_SECRET and falls back to SESSION_SECRET', () => {
  assert.equal(unsubscribeSecret({ UNSUBSCRIBE_SECRET: 'a', SESSION_SECRET: 'b' }), 'a');
  assert.equal(unsubscribeSecret({ SESSION_SECRET: 'b' }), 'b');
  assert.equal(unsubscribeSecret({}), null);
});

test('email normalisation is trim plus lowercase', () => {
  assert.equal(normalizeEmail('  A@B.CO  '), 'a@b.co');
});
