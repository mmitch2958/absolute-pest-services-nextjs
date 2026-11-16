import { randomBytes } from 'node:crypto';

/**
 * Pure rules for customer portal accounts (STE-540 P6).
 *
 * Portal accounts are invitation-only: an administrator creates the account
 * from a client record and hands the customer a one-time temporary password.
 * There is no public registration route. This module holds the validation and
 * policy so both the admin API and the tests use the same rules.
 */

export const PORTAL_ROLE = 'user';

export const MAX_EMAIL_LENGTH = 254;
export const MAX_NAME_LENGTH = 100;
export const MAX_PHONE_LENGTH = 40;
export const MAX_PASSWORD_LENGTH = 200;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type PortalValidation<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; field?: string };

export interface PortalAccountValues {
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  clientId: number;
}

export interface PortalLoginValues {
  email: string;
  password: string;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function normalizePortalEmail(raw: unknown): string {
  return text(raw).trim().toLowerCase();
}

export function isValidPortalEmail(email: string): boolean {
  return email.length > 0 && email.length <= MAX_EMAIL_LENGTH && EMAIL_PATTERN.test(email);
}

export function validatePortalAccountInput(body: unknown): PortalValidation<PortalAccountValues> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Account details are required.' };
  }

  const record = body as Record<string, unknown>;
  const email = normalizePortalEmail(record.email);

  if (!email) {
    return { ok: false, error: 'Email is required.', field: 'email' };
  }
  if (!isValidPortalEmail(email)) {
    return { ok: false, error: 'Enter a valid email address.', field: 'email' };
  }

  const firstName = text(record.firstName).trim();
  if (!firstName) {
    return { ok: false, error: 'First name is required.', field: 'firstName' };
  }
  if (firstName.length > MAX_NAME_LENGTH) {
    return { ok: false, error: 'First name is too long.', field: 'firstName' };
  }

  const lastName = text(record.lastName).trim();
  if (!lastName) {
    return { ok: false, error: 'Last name is required.', field: 'lastName' };
  }
  if (lastName.length > MAX_NAME_LENGTH) {
    return { ok: false, error: 'Last name is too long.', field: 'lastName' };
  }

  const phone = text(record.phone).trim();
  if (phone.length > MAX_PHONE_LENGTH) {
    return { ok: false, error: 'Phone number is too long.', field: 'phone' };
  }

  const clientIdRaw = record.clientId;
  const clientId =
    typeof clientIdRaw === 'number'
      ? clientIdRaw
      : typeof clientIdRaw === 'string' && /^\d+$/.test(clientIdRaw.trim())
        ? Number.parseInt(clientIdRaw.trim(), 10)
        : Number.NaN;

  if (!Number.isInteger(clientId) || clientId <= 0) {
    return { ok: false, error: 'Select the client record for this account.', field: 'clientId' };
  }

  return {
    ok: true,
    value: {
      email,
      firstName,
      lastName,
      phone: phone || null,
      clientId,
    },
  };
}

export function validatePortalLoginInput(body: unknown): PortalValidation<PortalLoginValues> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Email and password are required.' };
  }

  const record = body as Record<string, unknown>;
  const email = normalizePortalEmail(record.email);
  const password = text(record.password);

  if (!email || !password) {
    return { ok: false, error: 'Email and password are required.' };
  }
  if (!isValidPortalEmail(email)) {
    return { ok: false, error: 'Enter a valid email address.', field: 'email' };
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, error: 'Password is too long.', field: 'password' };
  }

  return { ok: true, value: { email, password } };
}

export interface PortalAccountCandidate {
  role: string;
  isActive: boolean;
}

/**
 * Returns a customer-facing refusal reason, or null when the account may sign
 * in. Staff accounts cannot use the customer portal even with a valid password.
 */
export function portalAccountRefusal(candidate: PortalAccountCandidate): string | null {
  if (!candidate.isActive) {
    return 'This account is inactive. Contact our office for help.';
  }
  if (candidate.role !== PORTAL_ROLE) {
    return 'This account cannot use the customer portal.';
  }
  return null;
}

/** 96 bits of entropy, URL-safe, shown to the administrator exactly once. */
export function generateTemporaryPassword(byteLength = 12): string {
  return randomBytes(byteLength).toString('base64url');
}
