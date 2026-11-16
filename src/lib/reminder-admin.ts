/**
 * Reminder and review configuration for the admin settings screen.
 *
 * Pure helpers only: validate what the settings form submits, convert the
 * values into the `system_settings` key/value rows that `reminder-rules.ts`
 * reads back, and parse the delivery-log query string. No database, clock or
 * network access happens here, so the rules can be tested on their own.
 */

import {
  DEFAULT_REMINDER_SETTINGS,
  DEFAULT_REVIEW_SETTINGS,
  type ReminderSettings,
  type ReviewSettings,
} from './reminder-rules';

export interface SettingRow {
  key: string;
  value: string;
}

export type Validation<T> = { ok: true; value: T } | { ok: false; errors: string[] };

const CUSTOM_MESSAGE_MAX = 500;

function asRecord(input: unknown): Record<string, unknown> {
  return input && typeof input === 'object' && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}

function readBoolean(raw: unknown, fallback: boolean, label: string, errors: string[]): boolean {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    const value = raw.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(value)) return true;
    if (['false', '0', 'no', 'off'].includes(value)) return false;
  }
  errors.push(`${label} must be true or false.`);
  return fallback;
}

interface IntRule {
  label: string;
  min: number;
  max: number;
}

function readInt(raw: unknown, fallback: number, rule: IntRule, errors: string[]): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  let parsed = Number.NaN;
  if (typeof raw === 'number') {
    parsed = raw;
  } else if (typeof raw === 'string' && /^-?\d+$/.test(raw.trim())) {
    parsed = Number.parseInt(raw.trim(), 10);
  }
  if (!Number.isInteger(parsed) || parsed < rule.min || parsed > rule.max) {
    errors.push(`${rule.label} must be a whole number from ${rule.min} to ${rule.max}.`);
    return fallback;
  }
  return parsed;
}

function readText(raw: unknown, fallback: string, maxLength: number, label: string, errors: string[]): string {
  if (raw === undefined || raw === null) return fallback;
  if (typeof raw !== 'string') {
    errors.push(`${label} must be text.`);
    return fallback;
  }
  const value = raw.trim();
  if (value.length > maxLength) {
    errors.push(`${label} must be ${maxLength} characters or fewer.`);
    return fallback;
  }
  return value;
}

function readUrl(
  raw: unknown,
  fallback: string | null,
  label: string,
  errors: string[],
  required: boolean,
): string | null {
  const text = readText(raw, fallback ?? '', 500, label, errors);
  if (!text) {
    if (required) {
      errors.push(`${label} is required.`);
      return fallback;
    }
    return fallback && !raw ? fallback : null;
  }
  if (!/^https?:\/\/\S+$/i.test(text)) {
    errors.push(`${label} must start with http:// or https://.`);
    return fallback;
  }
  return text;
}

export function isTimeZoneName(value: string): boolean {
  if (!value) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/** Validate the reminder half of the settings form. */
export function normalizeReminderSettings(input: unknown): Validation<ReminderSettings> {
  const raw = asRecord(input);
  const errors: string[] = [];
  const d = DEFAULT_REMINDER_SETTINGS;

  const timeZoneRaw = raw.reminder_timezone;
  let timeZone = d.reminder_timezone;
  if (timeZoneRaw !== undefined && timeZoneRaw !== null) {
    if (typeof timeZoneRaw !== 'string' || !isTimeZoneName(timeZoneRaw.trim())) {
      errors.push('Reminder time zone must be a valid time zone name, for example America/New_York.');
    } else {
      timeZone = timeZoneRaw.trim();
    }
  }

  const value: ReminderSettings = {
    reminders_enabled: readBoolean(raw.reminders_enabled, d.reminders_enabled, 'Reminders', errors),
    reminder_24h_enabled: readBoolean(
      raw.reminder_24h_enabled,
      d.reminder_24h_enabled,
      'Day-before reminders',
      errors,
    ),
    reminder_same_day_enabled: readBoolean(
      raw.reminder_same_day_enabled,
      d.reminder_same_day_enabled,
      'Day-of reminders',
      errors,
    ),
    reminder_email_enabled: readBoolean(
      raw.reminder_email_enabled,
      d.reminder_email_enabled,
      'Email reminders',
      errors,
    ),
    reminder_sms_enabled: readBoolean(raw.reminder_sms_enabled, d.reminder_sms_enabled, 'Text reminders', errors),
    reminder_inspection_enabled: readBoolean(
      raw.reminder_inspection_enabled,
      d.reminder_inspection_enabled,
      'Inspection reminders',
      errors,
    ),
    reminder_service_request_enabled: readBoolean(
      raw.reminder_service_request_enabled,
      d.reminder_service_request_enabled,
      'Service-request reminders',
      errors,
    ),
    reminder_job_log_enabled: readBoolean(
      raw.reminder_job_log_enabled,
      d.reminder_job_log_enabled,
      'Job reminders',
      errors,
    ),
    reminder_time_hour: readInt(
      raw.reminder_time_hour,
      d.reminder_time_hour,
      { label: 'Day-before send hour', min: 0, max: 23 },
      errors,
    ),
    reminder_timezone: timeZone,
  };

  if (errors.length) return { ok: false, errors };
  return { ok: true, value };
}

/** Validate the review-request half of the settings form. */
export function normalizeReviewSettings(input: unknown): Validation<ReviewSettings> {
  const raw = asRecord(input);
  const errors: string[] = [];
  const d = DEFAULT_REVIEW_SETTINGS;

  const googleReviewLink = readUrl(
    raw.review_google_link,
    d.googleReviewLink,
    'Google review link',
    errors,
    true,
  );
  const facebookReviewLink = readUrl(
    raw.review_facebook_link,
    d.facebookReviewLink,
    'Facebook review link',
    errors,
    false,
  );
  const customMessage = readText(
    raw.review_custom_message,
    d.customMessage ?? '',
    CUSTOM_MESSAGE_MAX,
    'Custom review message',
    errors,
  );

  const value: ReviewSettings = {
    enabled: readBoolean(raw.review_enabled, d.enabled, 'Review requests', errors),
    delayHours: readInt(
      raw.review_delay_hours,
      d.delayHours,
      { label: 'Review delay', min: 0, max: 24 * 30 },
      errors,
    ),
    cooldownDays: readInt(
      raw.review_cooldown_days,
      d.cooldownDays,
      { label: 'Review cooldown', min: 0, max: 3650 },
      errors,
    ),
    googleReviewLink: googleReviewLink ?? d.googleReviewLink,
    facebookReviewLink,
    customMessage: customMessage ? customMessage : null,
    maxPerYear: readInt(
      raw.review_max_per_year,
      d.maxPerYear,
      { label: 'Review requests per year', min: 0, max: 100 },
      errors,
    ),
  };

  if (errors.length) return { ok: false, errors };
  return { ok: true, value };
}

/** `system_settings` rows for the reminder keys read by `parseReminderSettings`. */
export function reminderSettingRows(settings: ReminderSettings): SettingRow[] {
  return [
    { key: 'reminders_enabled', value: String(settings.reminders_enabled) },
    { key: 'reminder_24h_enabled', value: String(settings.reminder_24h_enabled) },
    { key: 'reminder_same_day_enabled', value: String(settings.reminder_same_day_enabled) },
    { key: 'reminder_email_enabled', value: String(settings.reminder_email_enabled) },
    { key: 'reminder_sms_enabled', value: String(settings.reminder_sms_enabled) },
    { key: 'reminder_inspection_enabled', value: String(settings.reminder_inspection_enabled) },
    { key: 'reminder_service_request_enabled', value: String(settings.reminder_service_request_enabled) },
    { key: 'reminder_job_log_enabled', value: String(settings.reminder_job_log_enabled) },
    { key: 'reminder_time_hour', value: String(settings.reminder_time_hour) },
    { key: 'reminder_timezone', value: settings.reminder_timezone },
  ];
}

/** `system_settings` rows for the review keys read by `parseReviewSettings`. */
export function reviewSettingRows(settings: ReviewSettings): SettingRow[] {
  return [
    { key: 'review_enabled', value: String(settings.enabled) },
    { key: 'review_delay_hours', value: String(settings.delayHours) },
    { key: 'review_cooldown_days', value: String(settings.cooldownDays) },
    { key: 'review_google_link', value: settings.googleReviewLink },
    { key: 'review_facebook_link', value: settings.facebookReviewLink ?? '' },
    { key: 'review_custom_message', value: settings.customMessage ?? '' },
    { key: 'review_max_per_year', value: String(settings.maxPerYear) },
  ];
}

// ---------------------------------------------------------------------------
// Delivery-log queries
// ---------------------------------------------------------------------------

export type LogKind = 'reminder' | 'review';
export type ReminderLogStatus = 'all' | 'sent' | 'failed';
export type ReviewLogStatus = 'all' | 'pending' | 'sent' | 'failed' | 'skipped' | 'cancelled';

export interface DeliveryLogQuery {
  kind: LogKind;
  page: number;
  pageSize: number;
  offset: number;
  status: ReminderLogStatus | ReviewLogStatus;
  channel: 'all' | 'email' | 'sms';
  type: 'all' | '24h' | 'same_day';
  search: string;
  dateFrom: string | null;
  dateTo: string | null;
}

const PAGE_SIZE_DEFAULT = 25;
const PAGE_SIZE_MAX = 100;

/** True only for a real `YYYY-MM-DD` calendar day. */
export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

function readPositiveInt(raw: string | null, fallback: number, label: string, errors: string[]): number {
  if (raw === null || raw === '') return fallback;
  if (!/^\d+$/.test(raw)) {
    errors.push(`${label} must be a whole number.`);
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (parsed < 1) {
    errors.push(`${label} must be 1 or more.`);
    return fallback;
  }
  return parsed;
}

/** Parse and validate the delivery-log query string used by the admin screen. */
export function parseDeliveryLogQuery(params: URLSearchParams): Validation<DeliveryLogQuery> {
  const errors: string[] = [];

  const kindRaw = params.get('kind');
  if (kindRaw !== null && kindRaw !== '' && kindRaw !== 'reminder' && kindRaw !== 'review') {
    errors.push('Log type must be reminder or review.');
  }
  const kind: LogKind = kindRaw === 'review' ? 'review' : 'reminder';

  const page = readPositiveInt(params.get('page'), 1, 'Page', errors);
  const pageSize = Math.min(
    PAGE_SIZE_MAX,
    readPositiveInt(params.get('pageSize'), PAGE_SIZE_DEFAULT, 'Page size', errors),
  );

  const allowedStatuses: string[] =
    kind === 'review'
      ? ['all', 'pending', 'sent', 'failed', 'skipped', 'cancelled']
      : ['all', 'sent', 'failed'];
  const statusRaw = params.get('status') ?? 'all';
  if (!allowedStatuses.includes(statusRaw)) {
    errors.push(`Status must be one of: ${allowedStatuses.join(', ')}.`);
  }

  const channelRaw = params.get('channel') ?? 'all';
  if (!['all', 'email', 'sms'].includes(channelRaw)) {
    errors.push('Channel must be all, email or sms.');
  }

  const typeRaw = params.get('type') ?? 'all';
  if (!['all', '24h', 'same_day'].includes(typeRaw)) {
    errors.push('Reminder type must be all, 24h or same_day.');
  }

  const search = (params.get('search') ?? '').trim().slice(0, 120);

  const fromRaw = params.get('from') ?? '';
  const toRaw = params.get('to') ?? '';
  let dateFrom: string | null = null;
  let dateTo: string | null = null;
  if (fromRaw) {
    if (!isCalendarDate(fromRaw)) errors.push('Start date must be a real date in YYYY-MM-DD form.');
    else dateFrom = fromRaw;
  }
  if (toRaw) {
    if (!isCalendarDate(toRaw)) errors.push('End date must be a real date in YYYY-MM-DD form.');
    else dateTo = toRaw;
  }
  if (dateFrom && dateTo && dateFrom > dateTo) {
    errors.push('Start date must be on or before the end date.');
  }

  if (errors.length) return { ok: false, errors };
  return {
    ok: true,
    value: {
      kind,
      page,
      pageSize,
      offset: (page - 1) * pageSize,
      status: statusRaw as DeliveryLogQuery['status'],
      channel: channelRaw as DeliveryLogQuery['channel'],
      type: typeRaw as DeliveryLogQuery['type'],
      search,
      dateFrom,
      dateTo,
    },
  };
}
