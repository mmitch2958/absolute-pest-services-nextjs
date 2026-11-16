/**
 * Signed unsubscribe tokens for appointment reminders.
 *
 * The legacy app generated a UUID for the unsubscribe link but never stored it
 * before sending, so the link could not resolve to a customer (the opt-out
 * lookup requires a row that only existed after someone had already opted out).
 * Rather than add a table or column, the token is a self-contained,
 * tamper-proof value: base64url(payload) + "." + HMAC-SHA256(payload).
 */

import { createHmac, timingSafeEqual } from 'node:crypto';

const DEFAULT_TTL_DAYS = 90;

export interface UnsubscribePayload {
  email: string;
  /** Expiry, epoch milliseconds. */
  exp: number;
}

function sign(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

function toBase64Url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

function fromBase64Url(value: string): string | null {
  try {
    return Buffer.from(value, 'base64url').toString('utf8');
  } catch {
    return null;
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Create a token that lets the bearer unsubscribe `email` until `exp`. */
export function createUnsubscribeToken(
  email: string,
  secret: string,
  ttlDays: number = DEFAULT_TTL_DAYS,
  now: Date = new Date(),
): string | null {
  const address = normalizeEmail(email);
  if (!address || !secret) return null;
  const payload: UnsubscribePayload = {
    email: address,
    exp: now.getTime() + ttlDays * 24 * 60 * 60 * 1000,
  };
  const encoded = toBase64Url(JSON.stringify(payload));
  return `${encoded}.${sign(encoded, secret)}`;
}

/**
 * Verify a token and return the address it authorises. Returns null for
 * malformed, tampered, expired or unsigned tokens.
 */
export function verifyUnsubscribeToken(
  token: string,
  secret: string,
  now: Date = new Date(),
): string | null {
  if (!token || !secret) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, signature] = parts;
  if (!encoded || !signature) return null;

  const expected = sign(encoded, secret);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null;

  const decoded = fromBase64Url(encoded);
  if (!decoded) return null;
  let payload: UnsubscribePayload;
  try {
    payload = JSON.parse(decoded) as UnsubscribePayload;
  } catch {
    return null;
  }
  if (!payload || typeof payload.email !== 'string' || typeof payload.exp !== 'number') return null;
  if (!payload.email.includes('@')) return null;
  if (payload.exp <= now.getTime()) return null;
  return normalizeEmail(payload.email);
}

/** Signing secret from the environment; null when reminders cannot link out. */
export function unsubscribeSecret(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const secret = env.UNSUBSCRIBE_SECRET || env.SESSION_SECRET;
  return secret && secret.length > 0 ? secret : null;
}
