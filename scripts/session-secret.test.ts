import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  MIN_SESSION_SECRET_LENGTH,
  getSessionSecret,
  resetSessionSecretCache,
  resolveSessionSecret,
} from '../src/lib/session-secret';

const validSecret = 'a'.repeat(MIN_SESSION_SECRET_LENGTH);

test('production rejects a missing SESSION_SECRET with an actionable message', () => {
  assert.throws(
    () => resolveSessionSecret({ NODE_ENV: 'production' } as NodeJS.ProcessEnv),
    (error: Error) => {
      assert.match(error.message, /SESSION_SECRET is missing or empty/);
      assert.match(error.message, /32/);
      return true;
    },
  );
});

test('production rejects an empty or whitespace SESSION_SECRET', () => {
  assert.throws(
    () => resolveSessionSecret({ NODE_ENV: 'production', SESSION_SECRET: '   ' } as NodeJS.ProcessEnv),
    /SESSION_SECRET is missing or empty/,
  );
});

test('production rejects a secret shorter than the iron-session minimum', () => {
  assert.throws(
    () =>
      resolveSessionSecret({
        NODE_ENV: 'production',
        SESSION_SECRET: 'short-secret',
      } as NodeJS.ProcessEnv),
    /too short \(12 characters\)/,
  );
});

test('production returns a valid secret unchanged', () => {
  const resolved = resolveSessionSecret({
    NODE_ENV: 'production',
    SESSION_SECRET: validSecret,
  } as NodeJS.ProcessEnv);
  assert.equal(resolved, validSecret);
});

test('a valid secret is trimmed before use', () => {
  const resolved = resolveSessionSecret({
    NODE_ENV: 'production',
    SESSION_SECRET: `  ${validSecret}  `,
  } as NodeJS.ProcessEnv);
  assert.equal(resolved, validSecret);
});

test('development falls back to a local-only secret when none is configured', () => {
  const resolved = resolveSessionSecret({ NODE_ENV: 'development' } as NodeJS.ProcessEnv);
  assert.ok(resolved.length >= MIN_SESSION_SECRET_LENGTH);
  assert.match(resolved, /dev-only/i);
});

test('development still rejects a configured but too-short secret', () => {
  assert.throws(
    () => resolveSessionSecret({ NODE_ENV: 'development', SESSION_SECRET: 'short' } as NodeJS.ProcessEnv),
    /too short/,
  );
});

test('getSessionSecret caches the resolved value', () => {
  const original = process.env.SESSION_SECRET;
  const originalEnv = process.env.NODE_ENV;
  const mutableEnv = process.env as unknown as Record<string, string | undefined>;
  try {
    mutableEnv.NODE_ENV = 'production';
    process.env.SESSION_SECRET = validSecret;
    resetSessionSecretCache();
    assert.equal(getSessionSecret(), validSecret);

    process.env.SESSION_SECRET = 'b'.repeat(MIN_SESSION_SECRET_LENGTH);
    assert.equal(getSessionSecret(), validSecret, 'cached secret should be reused');

    resetSessionSecretCache();
    assert.equal(getSessionSecret(), 'b'.repeat(MIN_SESSION_SECRET_LENGTH));
  } finally {
    resetSessionSecretCache();
    if (original === undefined) delete process.env.SESSION_SECRET;
    else process.env.SESSION_SECRET = original;
    if (originalEnv === undefined) delete mutableEnv.NODE_ENV;
    else mutableEnv.NODE_ENV = originalEnv;
  }
});
