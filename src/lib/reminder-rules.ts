/**
 * Reminder and review delivery rules.
 *
 * Pure decision logic ported from the legacy APS reminder/review services
 * (server/reminders.ts, server/reviews.ts in AbsolutePestServices.com), adapted
 * to the APS key/value `system_settings` table. No database, clock or provider
 * access happens here so the rules can be tested without a network or a
 * database connection.
 */

export type ReminderType = '24h' | 'same_day';
export type ReminderChannel = 'email' | 'sms';

export interface ReminderSettings {
  reminders_enabled: boolean;
  reminder_24h_enabled: boolean;
  reminder_same_day_enabled: boolean;
  reminder_email_enabled: boolean;
  reminder_sms_enabled: boolean;
  reminder_inspection_enabled: boolean;
  reminder_service_request_enabled: boolean;
  reminder_job_log_enabled: boolean;
  /** Hour (0-23) in `reminder_timezone` when the 24h job should run. */
  reminder_time_hour: number;
  reminder_timezone: string;
}

export interface ReviewSettings {
  enabled: boolean;
  delayHours: number;
  cooldownDays: number;
  googleReviewLink: string;
  facebookReviewLink: string | null;
  customMessage: string | null;
  /** Legacy cap: no more than six review requests per client per year. */
  maxPerYear: number;
}

export const DEFAULT_REMINDER_SETTINGS: ReminderSettings = {
  reminders_enabled: true,
  reminder_24h_enabled: true,
  reminder_same_day_enabled: true,
  reminder_email_enabled: true,
  reminder_sms_enabled: true,
  reminder_inspection_enabled: true,
  reminder_service_request_enabled: true,
  reminder_job_log_enabled: true,
  reminder_time_hour: 16,
  reminder_timezone: 'America/New_York',
};

export const DEFAULT_REVIEW_SETTINGS: ReviewSettings = {
  enabled: true,
  delayHours: 24,
  cooldownDays: 30,
  googleReviewLink: 'https://g.page/r/CXh2r5bK1ZCXEBM/review',
  facebookReviewLink: null,
  customMessage: null,
  maxPerYear: 6,
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

/** Build a key/value lookup from `system_settings` rows. */
export function settingsLookup(rows: Array<{ key: string; value: string }>): Map<string, string> {
  const map = new Map<string, string>();
  for (const row of rows) {
    if (row && typeof row.key === 'string') map.set(row.key, row.value);
  }
  return map;
}

export function parseBooleanSetting(
  value: string | null | undefined,
  fallback: boolean,
): boolean {
  if (value === null || value === undefined) return fallback;
  const normalized = String(value).trim().toLowerCase();
  if (['true', '1', 'yes', 'on'].includes(normalized)) return true;
  if (['false', '0', 'no', 'off'].includes(normalized)) return false;
  return fallback;
}

export function parseIntSetting(
  value: string | null | undefined,
  fallback: number,
  min: number = 0,
  max: number = Number.MAX_SAFE_INTEGER,
): number {
  if (value === null || value === undefined || String(value).trim() === '') return fallback;
  const parsed = Number.parseInt(String(value), 10);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

/** Read reminder settings from the key/value settings table. */
export function parseReminderSettings(rows: Array<{ key: string; value: string }>): ReminderSettings {
  const map = settingsLookup(rows);
  const d = DEFAULT_REMINDER_SETTINGS;
  return {
    reminders_enabled: parseBooleanSetting(
      map.get('reminders_enabled') ?? map.get('reminder_enabled'),
      d.reminders_enabled,
    ),
    reminder_24h_enabled: parseBooleanSetting(map.get('reminder_24h_enabled'), d.reminder_24h_enabled),
    reminder_same_day_enabled: parseBooleanSetting(
      map.get('reminder_same_day_enabled'),
      d.reminder_same_day_enabled,
    ),
    reminder_email_enabled: parseBooleanSetting(
      map.get('reminder_email_enabled'),
      d.reminder_email_enabled,
    ),
    reminder_sms_enabled: parseBooleanSetting(map.get('reminder_sms_enabled'), d.reminder_sms_enabled),
    reminder_inspection_enabled: parseBooleanSetting(
      map.get('reminder_inspection_enabled'),
      d.reminder_inspection_enabled,
    ),
    reminder_service_request_enabled: parseBooleanSetting(
      map.get('reminder_service_request_enabled'),
      d.reminder_service_request_enabled,
    ),
    reminder_job_log_enabled: parseBooleanSetting(
      map.get('reminder_job_log_enabled'),
      d.reminder_job_log_enabled,
    ),
    reminder_time_hour: parseIntSetting(map.get('reminder_time_hour'), d.reminder_time_hour, 0, 23),
    reminder_timezone: (map.get('reminder_timezone') || d.reminder_timezone).trim() || d.reminder_timezone,
  };
}

/** Read review settings from the same key/value table (legacy `review_*` keys). */
export function parseReviewSettings(rows: Array<{ key: string; value: string }>): ReviewSettings {
  const map = settingsLookup(rows);
  const d = DEFAULT_REVIEW_SETTINGS;
  const link = (map.get('review_google_link') || '').trim();
  const facebook = (map.get('review_facebook_link') || '').trim();
  const custom = (map.get('review_custom_message') || '').trim();
  return {
    enabled: parseBooleanSetting(map.get('review_enabled'), d.enabled),
    delayHours: parseIntSetting(map.get('review_delay_hours'), d.delayHours, 0, 24 * 30),
    cooldownDays: parseIntSetting(map.get('review_cooldown_days'), d.cooldownDays, 0, 3650),
    googleReviewLink: link || d.googleReviewLink,
    facebookReviewLink: facebook || null,
    customMessage: custom || null,
    maxPerYear: parseIntSetting(map.get('review_max_per_year'), d.maxPerYear, 0, 100),
  };
}

/**
 * Eastern-time calendar date (YYYY-MM-DD) for a moment, so "today" means the
 * customer's day rather than the server's UTC day.
 */
export function calendarDateInZone(date: Date, timeZone: string = 'America/New_York'): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/**
 * Which reminder a given appointment is eligible for right now.
 *
 * - same day: the appointment is later today (same Eastern calendar date)
 * - 24h: the appointment is in the next 26 hours (a little slack so a
 *   once-a-day run still catches early appointments)
 */
export function classifyReminderWindow(
  appointmentAt: Date,
  now: Date,
  timeZone: string = 'America/New_York',
): ReminderType | null {
  const appt = appointmentAt.getTime();
  if (!Number.isFinite(appt) || appt <= now.getTime()) return null;
  if (calendarDateInZone(appointmentAt, timeZone) === calendarDateInZone(now, timeZone)) {
    return 'same_day';
  }
  if (appt - now.getTime() <= 26 * HOUR_MS) return '24h';
  return null;
}

/** Whether the reminder job for `type` may send anything at all. */
export function reminderJobEnabled(settings: ReminderSettings, type: ReminderType): boolean {
  if (!settings.reminders_enabled) return false;
  return type === '24h' ? settings.reminder_24h_enabled : settings.reminder_same_day_enabled;
}

export interface ReminderChannelInput {
  email: string | null | undefined;
  phone: string | null | undefined;
  emailEnabled: boolean;
  /** Email delivery capability on this server. Defaults to true. */
  emailConfigured?: boolean;
  smsEnabled: boolean;
  smsConfigured: boolean;
  emailOptOut: boolean;
  smsOptOut: boolean;
  emailAlreadyLogged: boolean;
  smsAlreadyLogged: boolean;
}

/**
 * Decide which channels to use for one appointment. Returns an empty list when
 * the customer has no usable contact details or every channel is suppressed.
 */
export type ReminderChannelBlock =
  | 'disabled'
  | 'not_configured'
  | 'no_contact'
  | 'opted_out'
  | 'already_sent';

export interface ReminderChannelDecision {
  channel: ReminderChannel;
  allowed: boolean;
  /** Why a channel was refused, or null when it may be used. */
  code: ReminderChannelBlock | null;
  reason: string;
}

export interface ReminderChannelExplainInput extends ReminderChannelInput {
  /** Restrict the answer to these channels (manual "send now" selections). */
  only?: ReminderChannel[];
}

/**
 * Explain each channel decision instead of only returning the usable ones, so
 * the admin screen can say why nothing would be sent. `planReminderChannels` is
 * this list with the refused channels removed, so both paths share one rule set.
 */
export function explainReminderChannels(input: ReminderChannelExplainInput): ReminderChannelDecision[] {
  const email = (input.email ?? '').trim();
  const phone = (input.phone ?? '').trim();
  const wanted: ReminderChannel[] = input.only && input.only.length ? input.only : ['email', 'sms'];
  const decisions: ReminderChannelDecision[] = [];

  for (const channel of wanted) {
    if (channel === 'email') {
      if (!input.emailEnabled) {
        decisions.push({ channel, allowed: false, code: 'disabled', reason: 'email reminders are switched off in settings' });
      } else if (input.emailConfigured === false) {
        decisions.push({ channel, allowed: false, code: 'not_configured', reason: 'email delivery is not configured on this server' });
      } else if (!email) {
        decisions.push({ channel, allowed: false, code: 'no_contact', reason: 'the customer has no email address' });
      } else if (input.emailOptOut) {
        decisions.push({ channel, allowed: false, code: 'opted_out', reason: 'the customer opted out of email reminders' });
      } else if (input.emailAlreadyLogged) {
        decisions.push({ channel, allowed: false, code: 'already_sent', reason: 'an email reminder was already sent for this appointment' });
      } else {
        decisions.push({ channel, allowed: true, code: null, reason: 'ready to send by email' });
      }
      continue;
    }

    if (!input.smsEnabled) {
      decisions.push({ channel, allowed: false, code: 'disabled', reason: 'text reminders are switched off in settings' });
    } else if (!input.smsConfigured) {
      decisions.push({ channel, allowed: false, code: 'not_configured', reason: 'text messaging is not configured on this server' });
    } else if (!phone) {
      decisions.push({ channel, allowed: false, code: 'no_contact', reason: 'the customer has no phone number' });
    } else if (input.smsOptOut) {
      decisions.push({ channel, allowed: false, code: 'opted_out', reason: 'the customer opted out of text reminders' });
    } else if (input.smsAlreadyLogged) {
      decisions.push({ channel, allowed: false, code: 'already_sent', reason: 'a text reminder was already sent for this appointment' });
    } else {
      decisions.push({ channel, allowed: true, code: null, reason: 'ready to send by text' });
    }
  }

  return decisions;
}

export function planReminderChannels(input: ReminderChannelInput): ReminderChannel[] {
  return explainReminderChannels(input)
    .filter((decision) => decision.allowed)
    .map((decision) => decision.channel);
}

export type ReviewDecision = 'send' | 'wait' | 'skip';

export interface ReviewEvaluationInput {
  settings: ReviewSettings;
  completedAt: Date | null;
  now: Date;
  lastSentAt: Date | null;
  sentThisYear: number;
}

export interface ReviewEvaluation {
  decision: ReviewDecision;
  reason: string;
  scheduledAt?: Date;
}

/**
 * Legacy review rules: honour the global switch, the per-job delay, the
 * per-client cooldown and the yearly cap before anything is sent.
 */
export function evaluateReviewRequest(input: ReviewEvaluationInput): ReviewEvaluation {
  const { settings, completedAt, now, lastSentAt, sentThisYear } = input;
  if (!settings.enabled) return { decision: 'skip', reason: 'review requests are disabled' };
  if (!completedAt || !Number.isFinite(completedAt.getTime())) {
    return { decision: 'skip', reason: 'job has no completed date' };
  }
  if (settings.maxPerYear > 0 && sentThisYear >= settings.maxPerYear) {
    return { decision: 'skip', reason: `yearly cap of ${settings.maxPerYear} review requests reached` };
  }
  if (lastSentAt && settings.cooldownDays > 0) {
    const elapsed = now.getTime() - lastSentAt.getTime();
    if (elapsed >= 0 && elapsed < settings.cooldownDays * DAY_MS) {
      return {
        decision: 'skip',
        reason: `client received a review request within the ${settings.cooldownDays}-day cooldown`,
      };
    }
  }
  const scheduledAt = new Date(completedAt.getTime() + settings.delayHours * HOUR_MS);
  if (scheduledAt.getTime() > now.getTime()) {
    return { decision: 'wait', reason: 'review delay has not elapsed', scheduledAt };
  }
  return { decision: 'send', reason: 'eligible', scheduledAt };
}

/** Customer-facing unsubscribe link, when a signing secret is configured. */
export function unsubscribeUrlFor(token: string | null, baseUrl?: string | null): string | null {
  if (!token) return null;
  const base = (baseUrl || 'https://absolutepestservices.com').replace(/\/+$/, '');
  return `${base}/api/reminders/unsubscribe?token=${encodeURIComponent(token)}`;
}

/** Human-readable appointment summary used by both email and SMS bodies. */
export function formatAppointmentWhen(
  date: Date,
  timeZone: string = 'America/New_York',
): { date: string; time: string } {
  const dateText = new Intl.DateTimeFormat('en-US', {
    timeZone,
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
  const timeText = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(date);
  return { date: dateText, time: timeText };
}
