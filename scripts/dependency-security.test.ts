import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import sharp from 'sharp';
import { Storage } from '@google-cloud/storage';
import { Client } from '@replit/object-storage';
import { z } from 'zod';

const require = createRequire(import.meta.url);

test('Google storage consumers retain the CommonJS UUID API after the security override', () => {
  // UUID 12+ is ESM-only. Keep the patched 11.x line for these CJS consumers.
  const consumers = [
    require.resolve('teeny-request'),
    createRequire(require.resolve('@google-cloud/storage')).resolve('gaxios'),
    createRequire(require.resolve('gtoken')).resolve('gaxios'),
  ];
  for (const consumer of consumers) {
    const uuid = createRequire(consumer)('uuid');
    assert.match(uuid.v4(), /^[0-9a-f-]{36}$/);
    assert.throws(() => uuid.v5('test', uuid.v5.DNS, new Uint8Array(8)), RangeError);
  }
  assert.ok(new Storage({ projectId: 'test-only' }));
  assert.ok(new Client());
});

test('TypeScript ESLint consumer supports patched minimatch and brace expansion', () => {
  const estree = createRequire(require.resolve('typescript-eslint')).resolve('@typescript-eslint/typescript-estree');
  const { Minimatch } = createRequire(estree)('minimatch');
  const pattern = new Minimatch('src/**/*.{ts,tsx}');
  assert.equal(pattern.match('src/lib/email.ts'), true);
  assert.equal(pattern.match('src/components/Test.tsx'), true);
  assert.equal(pattern.match('src/lib/email.js'), false);
});

test('sharp still processes images with its patched native image libraries', async () => {
  const output = await sharp({
    create: { width: 2, height: 2, channels: 3, background: '#ffffff' },
  }).webp().toBuffer();
  const metadata = await sharp(output).metadata();
  assert.equal(metadata.format, 'webp');
  assert.equal(metadata.width, 2);
});

test('patched schema validation accepts valid input and rejects invalid collections', () => {
  const schema = z.array(z.string()).max(2);
  assert.deepEqual(schema.parse(['one', 'two']), ['one', 'two']);
  assert.equal(schema.safeParse(['one', 'two', 'three']).success, false);
  assert.equal(schema.safeParse([1]).success, false);
});
