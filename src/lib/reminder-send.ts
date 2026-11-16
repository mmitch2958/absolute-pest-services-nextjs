/**
 * Delivery of appointment reminders for one inspection.
 *
 * The cron service and the admin "send now" action both call this module, so a
 * manual send obeys the same settings, opt-outs and duplicate rules as the
 * scheduled job. All rule decisions live in `reminder-rules.ts`; this file only
 * loads rows, calls the senders and records the result.
 */

import { sql } from './db';
import { sendAppointmentReminderEmail } from './email';
import { isSMSConfigured, sendAppointmentReminderSMS } from './sms';
import { createUnsubscribeToken, unsubscribeSecret } from './unsubscribe-token';
import {
  classifyReminderWindow,
  explainReminderChannels,
  parseReminderSettings,
  unsubscribeUrlFor,
  type ReminderChannel,
  type ReminderSettings,
  type ReminderType,
} from './reminder-rules';

export const DEFAULT_BASE_URL = 'https://absolutepestservices.com';

interface SettingRow {
  key: string;
  value: string;
}

interface InspectionRow {
  id: number;
  first_name: string;
  last_name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  service_type: string;
  preferred_date: Date | string;
}

interface OptOutRow {
  email: string | null;
  phone: string | null;
  opt_out_type: string;
}

export interface ReminderSendContext {
  settings: ReminderSettings;
  emailOptOuts: Set<string>;
  phoneOptOuts: Set<string>;
  emailConfigured: boolean;
  smsConfigured: boolean;
  secret: string | null;
  baseUrl: string;
  now: Date;
}

export type ReminderFailureCode = 'not_found' | 'not_configured';

export class ReminderSendError extends Error {
  readonly code: ReminderFailureCode;

  constructor(code: ReminderFailureCode, message: string) {
    super(message);
    this.name = 'ReminderSendError';
    this.code = code;
  }
}

export interface ReminderChannelResult {
  channel: ReminderChannel;
  success: boolean;
  error: string | null;
}

export interface SuppressedChannel {
  channel: ReminderChannel;
  code: string;
  reason: string;
}

export interface ReminderSendOutcome {
  inspectionId: number;
  customerName: string;
  appointmentAt: string;
  reminderType: ReminderType;
  sent: ReminderChannelResult[];
  suppressed: SuppressedChannel[];
  /** Set when nothing was attempted: outside the job window, or already sent. */
  skipped: 'outside_window' | 'already_sent' | null;
}

export function normalizePhone(value: string): string {
  return value.replace(/\D/g, '').slice(-10);
}

export function baseUrlFromEnv(): string {
  return process.env.BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || DEFAULT_BASE_URL;
}

/** Settings, opt-outs and delivery capability, loaded once per job run. */
export async function loadReminderContext(now: Date = new Date()): Promise<ReminderSendContext> {
  const settingRows = (await sql`
    SELECT key, value
    FROM system_settings
    WHERE key LIKE 'reminder%'
  `) as SettingRow[];

  const optOutRows = (await sql`
    SELECT email, phone, opt_out_type FROM reminder_opt_outs
  `) as OptOutRow[];

  const emailOptOuts = new Set<string>();
  const phoneOptOuts = new Set<string>();
  for (const row of optOutRows) {
    const appliesToAll = row.opt_out_type === 'all';
    if (row.email && (appliesToAll || row.opt_out_type === 'email')) {
      emailOptOuts.add(row.email.trim().toLowerCase());
    }
    if (row.phone && (appliesToAll || row.opt_out_type === 'sms')) {
      phoneOptOuts.add(normalizePhone(row.phone));
    }
  }

  return {
    settings: parseReminderSettings(settingRows),
    emailOptOuts,
    phoneOptOuts,
    emailConfigured: Boolean(process.env.SENDGRID_API_KEY),
    smsConfigured: isSMSConfigured(),
    secret: unsubscribeSecret(),
    baseUrl: baseUrlFromEnv(),
    now,
  };
}

async function alreadySentChannels(
  inspectionId: number,
  reminderType: ReminderType,
): Promise<Set<ReminderChannel>> {
  const rows = (await sql`
    SELECT channel
    FROM reminder_logs
    WHERE appointment_type = 'inspection'
      AND appointment_id = ${inspectionId}
      AND reminder_type = ${reminderType}
      AND success = TRUE
  `) as { channel: string }[];
  const channels = new Set<ReminderChannel>();
  for (const row of rows) {
    if (row.channel === 'email' || row.channel === 'sms') channels.add(row.channel);
  }
  return channels;
}

async function logReminder(
  inspectionId: number,
  reminderType: ReminderType,
  channel: ReminderChannel,
  email: string | null,
  phone: string | null,
  success: boolean,
  errorMessage: string | null,
): Promise<void> {
  await sql`
    INSERT INTO reminder_logs (
      appointment_type, appointment_id, reminder_type, channel,
      recipient_email, recipient_phone, sent_at, success, error_message
    ) VALUES (
      'inspection',
      ${inspectionId},
      ${reminderType},
      ${channel},
      ${email},
      ${phone},
      NOW(),
      ${success},
      ${errorMessage}
    )
  `;
}

export interface SendInspectionReminderInput {
  inspectionId: number;
  /** Defaults to the window the appointment currently falls in. */
  reminderType?: ReminderType;
  /** Restrict to these channels. Defaults to every usable channel. */
  channels?: ReminderChannel[];
  /** Resend even when a successful reminder is already logged. Opt-outs still apply. */
  force?: boolean;
  /** Scheduled job mode: refuse to send when the appointment is out of window. */
  requireWindow?: boolean;
  now?: Date;
  context?: ReminderSendContext;
}

/** Send one appointment reminder and record every attempt in `reminder_logs`. */
export async function sendInspectionReminder(
  input: SendInspectionReminderInput,
): Promise<ReminderSendOutcome> {
  const now = input.now ?? new Date();
  const context = input.context ?? (await loadReminderContext(now));

  const rows = (await sql`
    SELECT
      ins.id,
      ins.first_name,
      ins.last_name,
      ins.email,
      ins.phone,
      ins.address,
      ins.city,
      ins.service_type,
      ins.preferred_date
    FROM inspection_schedules ins
    WHERE ins.id = ${input.inspectionId}
  `) as InspectionRow[];

  const inspection = rows[0];
  if (!inspection) {
    throw new ReminderSendError('not_found', 'No inspection schedule was found with that id.');
  }

  const appointmentAt = new Date(inspection.preferred_date);
  const window = classifyReminderWindow(appointmentAt, now, context.settings.reminder_timezone);
  const reminderType: ReminderType = input.reminderType ?? window ?? '24h';

  const base = {
    inspectionId: inspection.id,
    customerName: `${inspection.first_name} ${inspection.last_name}`.trim(),
    appointmentAt: appointmentAt.toISOString(),
    reminderType,
  };

  if (input.requireWindow && window !== reminderType) {
    return { ...base, sent: [], suppressed: [], skipped: 'outside_window' };
  }

  if (!context.emailConfigured && !context.smsConfigured) {
    throw new ReminderSendError(
      'not_configured',
      'Neither email nor text delivery is configured on this server.',
    );
  }

  const existing = input.force
    ? new Set<ReminderChannel>()
    : await alreadySentChannels(inspection.id, reminderType);

  const email = (inspection.email ?? '').trim();
  const phone = (inspection.phone ?? '').trim();

  const decisions = explainReminderChannels({
    email,
    phone,
    emailEnabled: context.settings.reminder_email_enabled,
    emailConfigured: context.emailConfigured,
    smsEnabled: context.settings.reminder_sms_enabled,
    smsConfigured: context.smsConfigured,
    emailOptOut: email ? context.emailOptOuts.has(email.toLowerCase()) : false,
    smsOptOut: phone ? context.phoneOptOuts.has(normalizePhone(phone)) : false,
    emailAlreadyLogged: existing.has('email'),
    smsAlreadyLogged: existing.has('sms'),
    only: input.channels,
  });

  const suppressed: SuppressedChannel[] = decisions
    .filter((decision) => !decision.allowed)
    .map((decision) => ({
      channel: decision.channel,
      code: decision.code ?? 'disabled',
      reason: decision.reason,
    }));
  const usable = decisions.filter((decision) => decision.allowed).map((decision) => decision.channel);

  if (usable.length === 0) {
    const allAlreadySent =
      suppressed.length > 0 && suppressed.every((item) => item.code === 'already_sent');
    return { ...base, sent: [], suppressed, skipped: allAlreadySent ? 'already_sent' : null };
  }

  const sent: ReminderChannelResult[] = [];

  for (const channel of usable) {
    if (channel === 'email') {
      const token = context.secret ? createUnsubscribeToken(email, context.secret) : null;
      const result = await sendAppointmentReminderEmail({
        to: email,
        customerName: base.customerName,
        serviceType: inspection.service_type,
        appointmentDate: appointmentAt,
        address: inspection.address,
        city: inspection.city,
        reminderType,
        unsubscribeUrl: unsubscribeUrlFor(token, context.baseUrl),
      });
      await logReminder(
        inspection.id,
        reminderType,
        'email',
        email,
        null,
        result.success,
        result.success ? null : result.error ?? 'Email send failed',
      );
      sent.push({ channel, success: result.success, error: result.success ? null : result.error ?? 'Email send failed' });
      continue;
    }

    const result = await sendAppointmentReminderSMS({
      phone,
      serviceType: inspection.service_type,
      appointmentDate: appointmentAt,
      address: inspection.address,
      reminderType,
    });
    await logReminder(
      inspection.id,
      reminderType,
      'sms',
      null,
      phone,
      result.success,
      result.success ? null : result.error ?? 'SMS send failed',
    );
    sent.push({ channel, success: result.success, error: result.success ? null : result.error ?? 'SMS send failed' });
  }

  return { ...base, sent, suppressed, skipped: null };
}
