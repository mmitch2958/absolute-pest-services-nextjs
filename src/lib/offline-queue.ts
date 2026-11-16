/**
 * Offline job-log queue rules (STE-540 P9).
 *
 * Pure module: no IndexedDB, no `window`, no clock reads unless the caller
 * passes `now`. The browser store (`offline-store.ts`) and the sync engine
 * (`offline-sync.ts`) both use these rules, and the server route
 * (`app/api/field/sync/route.ts`) re-validates every entry with the same
 * function so a tampered client cannot bypass it.
 *
 * Unit tested in `scripts/offline-sync.test.ts`.
 */

export const QUEUE_VERSION = 1;

/** Maximum number of queued job logs accepted in one sync request. */
export const MAX_SYNC_BATCH = 20;

/** A device clock more than this far from the server is flagged for review. */
export const CLOCK_SKEW_LIMIT_MS = 48 * 60 * 60 * 1000;

export const RETRY_BASE_DELAY_MS = 5_000;
export const RETRY_MAX_DELAY_MS = 5 * 60 * 1000;

export const MAX_ATTEMPTS_BEFORE_NOTICE = 3;

const LOCAL_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type QueueStatus = 'pending' | 'failed';

export interface JobLogDraft {
  customerName?: unknown;
  clientId?: unknown;
  siteLocation?: unknown;
  siteAddress?: unknown;
  servicedArea?: unknown;
  workPerformed?: unknown;
  jobDate?: unknown;
  serviceRateId?: unknown;
  amount?: unknown;
  materials?: unknown;
  propertyType?: unknown;
  isNewCustomer?: unknown;
  newCustomerAddress?: unknown;
}

export interface NormalizedJobLog {
  customerName: string;
  clientId: number | null;
  siteLocation: string;
  siteAddress: string | null;
  servicedArea: string;
  workPerformed: string;
  /** `YYYY-MM-DD` in the office time zone (the field form already sends this). */
  jobDate: string;
  serviceRateId: number | null;
  /** Fixed two-decimal string, e.g. `"200.00"`. */
  amount: string;
  materials: unknown[] | null;
  propertyType: 'residential' | 'commercial';
  isNewCustomer: boolean;
  newCustomerAddress: string | null;
}

export interface QueuedJobLog {
  localId: string;
  /** Technician who wrote the log. A shared tablet can hold logs for more than one person. */
  employeeId: number | null;
  payload: NormalizedJobLog;
  /** Device clock when the technician submitted the form. */
  createdAt: string;
  status: QueueStatus;
  attempts: number;
  lastAttemptAt: string | null;
  lastError: string | null;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

export type ValidationResult =
  | { ok: true; value: NormalizedJobLog }
  | { ok: false; issue: ValidationIssue };

function fail(field: string, message: string): ValidationResult {
  return { ok: false, issue: { field, message } };
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function optionalId(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

/** True for a real calendar day in `YYYY-MM-DD`, not just a matching shape. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** `2026-11-16` -> `2026-11-16T00:00:00.000Z` (matches the existing endpoint). */
export function jobDateToIso(value: string): string {
  return `${value}T00:00:00.000Z`;
}

/**
 * Parse an amount the technician typed. Empty input is invalid on purpose:
 * the old API silently stored `200.00` when the field was missing, which is
 * how a blank price reached an invoice.
 */
export function normalizeAmount(value: unknown): string | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || value > 1_000_000) return null;
    return value.toFixed(2);
  }
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().replace(/^\$/, '');
  if (trimmed === '') return null;
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) return null;
  return parsed.toFixed(2);
}

export function isValidLocalId(value: unknown): value is string {
  return typeof value === 'string' && LOCAL_ID_PATTERN.test(value);
}

/** ISO timestamp from the device, or null when it cannot be read. */
export function parseClientTimestamp(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const millis = Date.parse(value);
  if (!Number.isFinite(millis)) return null;
  return new Date(millis).toISOString();
}

/**
 * Validate and normalize one job-log draft. Called on the device before a
 * record enters the queue and again on the server before any write.
 */
export function validateJobLogDraft(input: unknown): ValidationResult {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return fail('form', 'The job log is empty or not readable.');
  }
  const draft = input as JobLogDraft;

  const customerName = text(draft.customerName);
  if (!customerName) return fail('customerName', 'Customer name is required.');
  if (customerName.length > 200) return fail('customerName', 'Customer name is too long (200 characters maximum).');

  const siteLocation = text(draft.siteLocation);
  if (!siteLocation) return fail('siteLocation', 'Site location is required.');
  if (siteLocation.length > 200) return fail('siteLocation', 'Site location is too long (200 characters maximum).');

  const servicedArea = text(draft.servicedArea);
  if (!servicedArea) return fail('servicedArea', 'Serviced area is required.');
  if (servicedArea.length > 200) return fail('servicedArea', 'Serviced area is too long (200 characters maximum).');

  const workPerformed = text(draft.workPerformed);
  if (!workPerformed) return fail('workPerformed', 'Work performed is required.');
  if (workPerformed.length > 5_000) return fail('workPerformed', 'Work performed is too long (5,000 characters maximum).');

  if (!isCalendarDate(draft.jobDate)) {
    return fail('jobDate', 'Job date must be a real date in YYYY-MM-DD format.');
  }

  const amount = normalizeAmount(draft.amount);
  if (amount === null) {
    return fail('amount', 'Enter the amount charged, for example 200.00.');
  }

  const siteAddress = text(draft.siteAddress);
  if (siteAddress && siteAddress.length > 300) return fail('siteAddress', 'Site address is too long (300 characters maximum).');

  const newCustomerAddress = text(draft.newCustomerAddress);
  if (newCustomerAddress && newCustomerAddress.length > 300) {
    return fail('newCustomerAddress', 'Customer address is too long (300 characters maximum).');
  }

  const isNewCustomer = draft.isNewCustomer === true;
  if (isNewCustomer && !newCustomerAddress) {
    return fail('newCustomerAddress', 'Address is required for a new customer.');
  }

  const propertyType = draft.propertyType === 'commercial' ? 'commercial' : 'residential';

  let materials: unknown[] | null = null;
  if (Array.isArray(draft.materials)) {
    materials = draft.materials.filter((entry) => entry && typeof entry === 'object');
    if (materials.length === 0) materials = null;
  }

  return {
    ok: true,
    value: {
      customerName,
      clientId: optionalId(draft.clientId),
      siteLocation,
      siteAddress,
      servicedArea,
      workPerformed,
      jobDate: draft.jobDate,
      serviceRateId: optionalId(draft.serviceRateId),
      amount,
      materials,
      propertyType,
      isNewCustomer,
      newCustomerAddress,
    },
  };
}

export function createQueueRecord(
  localId: string,
  payload: NormalizedJobLog,
  createdAt: string,
  employeeId: number | null = null,
): QueuedJobLog {
  return {
    localId,
    employeeId,
    payload,
    createdAt,
    status: 'pending',
    attempts: 0,
    lastAttemptAt: null,
    lastError: null,
  };
}

/**
 * True when the record belongs to the technician now signed in. Logs written
 * by someone else stay on the device until that person signs in again, so the
 * server never files work under the wrong employee.
 */
export function isOwnedBy(record: QueuedJobLog, employeeId: number | null): boolean {
  if (employeeId === null) return record.employeeId === null || record.employeeId === undefined;
  return record.employeeId === employeeId;
}

/** Backoff: 5s, 10s, 20s ... capped at five minutes. */
export function retryDelayMs(attempts: number): number {
  if (!Number.isFinite(attempts) || attempts <= 0) return 0;
  const delay = RETRY_BASE_DELAY_MS * 2 ** (Math.min(attempts, 10) - 1);
  return Math.min(delay, RETRY_MAX_DELAY_MS);
}

/** True when the record may be sent again at `nowMs`. */
export function isDueForSync(record: QueuedJobLog, nowMs: number): boolean {
  if (!record || typeof record.localId !== 'string') return false;
  if (!record.lastAttemptAt) return true;
  const last = Date.parse(record.lastAttemptAt);
  if (!Number.isFinite(last)) return true;
  return nowMs - last >= retryDelayMs(record.attempts);
}

/**
 * A device clock more than 48 hours away from the server flags the job log
 * for admin review. An unreadable timestamp is also flagged, because the
 * office cannot tell when the technician actually did the work.
 */
export function needsAdminReview(clientCreatedAt: string | null, serverNowMs: number): boolean {
  if (!clientCreatedAt) return true;
  const clientMillis = Date.parse(clientCreatedAt);
  if (!Number.isFinite(clientMillis)) return true;
  return Math.abs(serverNowMs - clientMillis) > CLOCK_SKEW_LIMIT_MS;
}

export interface QueueSummary {
  pending: number;
  failed: number;
  total: number;
  oldestCreatedAt: string | null;
  nextRetryAt: string | null;
}

export function summarizeQueue(records: QueuedJobLog[], nowMs: number): QueueSummary {
  const summary: QueueSummary = {
    pending: 0,
    failed: 0,
    total: records.length,
    oldestCreatedAt: null,
    nextRetryAt: null,
  };
  let nextRetryMs = Number.POSITIVE_INFINITY;

  for (const record of records) {
    if (record.status === 'failed') summary.failed += 1;
    else summary.pending += 1;

    if (record.createdAt && (!summary.oldestCreatedAt || record.createdAt < summary.oldestCreatedAt)) {
      summary.oldestCreatedAt = record.createdAt;
    }

    const last = record.lastAttemptAt ? Date.parse(record.lastAttemptAt) : Number.NaN;
    const dueAt = Number.isFinite(last) ? last + retryDelayMs(record.attempts) : nowMs;
    if (dueAt > nowMs) nextRetryMs = Math.min(nextRetryMs, dueAt);
  }

  if (Number.isFinite(nextRetryMs)) summary.nextRetryAt = new Date(nextRetryMs).toISOString();
  return summary;
}
