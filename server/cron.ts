/**
 * APS Background Jobs — Cron Service
 *
 * Runs alongside the Next.js server via `concurrently`.
 * Three scheduled jobs:
 *   1. Overdue invoice check     — 9:00 AM ET daily
 *   2. Review request dispatcher — hourly (delay, cooldown and yearly cap honoured)
 *   3. Appointment reminders     — 24h at 4:00 PM ET, same-day at 7:00 AM ET
 *
 * Reminder and review settings are read from the `system_settings` key/value
 * table, which is how both the legacy app and APS store them. Nothing here
 * writes schema; the reminder and review tables already exist.
 *
 * Uses the Neon SQL client from ../src/lib/db.ts
 */

import { sql } from '../src/lib/db';
import { sendAppointmentReminderEmail, sendReviewRequestEmail } from '../src/lib/email';
import {
  isSMSConfigured,
  sendAppointmentReminderSMS,
} from '../src/lib/sms';
import {
  classifyReminderWindow,
  evaluateReviewRequest,
  parseReminderSettings,
  parseReviewSettings,
  planReminderChannels,
  reminderJobEnabled,
  unsubscribeUrlFor,
  type ReminderChannel,
  type ReminderType,
} from '../src/lib/reminder-rules';
import { createUnsubscribeToken, unsubscribeSecret } from '../src/lib/unsubscribe-token';

const BASE_URL = process.env.BASE_URL || process.env.NEXT_PUBLIC_BASE_URL || 'https://absolutepestservices.com';

// ---------------------------------------------------------------------------
// Time helpers (Eastern Time)
// ---------------------------------------------------------------------------

function getEasternHour(): number {
  // Eastern time (EST/EDT)
  const et = new Date().toLocaleString('en-US', { timeZone: 'America/New_York' });
  return new Date(et).getHours();
}

function getEasternDateKey(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

interface SettingRow {
  key: string;
  value: string;
}

async function loadAppSettings(): Promise<SettingRow[]> {
  return (await sql`
    SELECT key, value
    FROM system_settings
    WHERE key LIKE 'reminder%' OR key LIKE 'review%'
  `) as SettingRow[];
}

// ---------------------------------------------------------------------------
// Job 1: Overdue Invoice Check — 9:00 AM ET daily
// ---------------------------------------------------------------------------

async function checkOverdueInvoices(): Promise<void> {
  console.log('[cron] Running overdue invoice check...');

  try {
    // Find sent invoices past their due date
    const overdueRows = await sql`
      SELECT id, invoice_number, due_date
      FROM invoices
      WHERE status = 'sent'
        AND due_date < NOW()
    ` as { id: number; invoice_number: string; due_date: Date }[];

    if (overdueRows.length === 0) {
      console.log('[cron] No overdue invoices found.');
      return;
    }

    for (const row of overdueRows) {
      // Update status to overdue
      await sql`
        UPDATE invoices
        SET status = 'overdue', updated_at = NOW()
        WHERE id = ${row.id}
      `;

      // Log the status change
      await sql`
        INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor, note, created_at)
        VALUES (
          ${row.id},
          'sent',
          'overdue',
          'system',
          ${`Auto-marked overdue: due date was ${row.due_date.toISOString()}`},
          NOW()
        )
      `;

      console.log(`[cron] Invoice ${row.invoice_number} marked overdue.`);
    }

    console.log(`[cron] Overdue invoice check complete. Updated ${overdueRows.length} invoice(s).`);
  } catch (err) {
    console.error('[cron] checkOverdueInvoices failed:', err);
  }
}

// ---------------------------------------------------------------------------
// Job 2: Review Request Dispatcher — hourly
// ---------------------------------------------------------------------------

interface ReviewCandidate {
  job_log_id: number;
  client_id: number;
  completed_date: Date;
  customer_name: string | null;
  site_location: string | null;
  work_performed: string | null;
  client_name: string;
  client_email: string;
  last_sent_at: Date | null;
  sent_this_year: string | number;
}

async function dispatchReviewRequests(): Promise<void> {
  console.log('[cron] Running review request dispatcher...');

  if (!process.env.SENDGRID_API_KEY) {
    console.log('[cron] SENDGRID_API_KEY is not set — review requests skipped.');
    return;
  }

  try {
    const settings = parseReviewSettings(await loadAppSettings());
    if (!settings.enabled) {
      console.log('[cron] Review requests are disabled in settings.');
      return;
    }

    const now = new Date();
    const rows = (await sql`
      SELECT
        jl.id            AS job_log_id,
        jl.client_id,
        jl.completed_date,
        jl.customer_name,
        jl.site_location,
        jl.work_performed,
        c.name           AS client_name,
        c.email          AS client_email,
        (
          SELECT MAX(r.sent_at) FROM review_request_logs r
          WHERE r.client_id = jl.client_id AND r.status = 'sent'
        )                AS last_sent_at,
        (
          SELECT COUNT(*) FROM review_request_logs r
          WHERE r.client_id = jl.client_id
            AND r.status = 'sent'
            AND r.sent_at >= date_trunc('year', NOW())
        )                AS sent_this_year
      FROM job_logs jl
      JOIN clients c ON c.id = jl.client_id
      WHERE jl.status = 'completed'
        AND jl.completed_date IS NOT NULL
        AND c.email IS NOT NULL
        AND c.email <> ''
        AND c.review_opt_out = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM review_request_logs x WHERE x.job_log_id = jl.id
        )
      ORDER BY jl.completed_date ASC
      LIMIT 50
    `) as ReviewCandidate[];

    if (rows.length === 0) {
      console.log('[cron] No pending review requests.');
      return;
    }

    let sent = 0;
    let skipped = 0;

    for (const row of rows) {
      const evaluation = evaluateReviewRequest({
        settings,
        completedAt: row.completed_date ? new Date(row.completed_date) : null,
        now,
        lastSentAt: row.last_sent_at ? new Date(row.last_sent_at) : null,
        sentThisYear: Number(row.sent_this_year ?? 0),
      });

      if (evaluation.decision === 'wait') {
        console.log(
          `[cron] Review for job_log_id=${row.job_log_id} waits until ` +
          `${evaluation.scheduledAt?.toISOString() ?? 'later'}.`,
        );
        continue;
      }

      if (evaluation.decision === 'skip') {
        // Record the decision so the same job is not reconsidered every hour.
        await sql`
          INSERT INTO review_request_logs (
            client_id, job_log_id, invoice_id, recipient_email,
            trigger_type, status, scheduled_send_at, attempt_count, created_at
          ) VALUES (
            ${row.client_id},
            ${row.job_log_id},
            NULL,
            ${row.client_email},
            'job_completion',
            'skipped',
            NOW(),
            0,
            NOW()
          )
        `;
        skipped++;
        console.log(`[cron] Review for job_log_id=${row.job_log_id} skipped: ${evaluation.reason}.`);
        continue;
      }

      const inserted = (await sql`
        INSERT INTO review_request_logs (
          client_id, job_log_id, invoice_id, recipient_email,
          trigger_type, status, scheduled_send_at, attempt_count, created_at
        ) VALUES (
          ${row.client_id},
          ${row.job_log_id},
          NULL,
          ${row.client_email},
          'job_completion',
          'pending',
          NOW(),
          0,
          NOW()
        )
        RETURNING id
      `) as { id: number }[];
      const logId = inserted[0]?.id;

      const result = await sendReviewRequestEmail({
        to: row.client_email,
        customerName: row.customer_name || row.client_name || 'Customer',
        jobDate: new Date(row.completed_date),
        siteLocation: row.site_location,
        serviceDescription: row.work_performed,
        googleReviewLink: settings.googleReviewLink,
        facebookReviewLink: settings.facebookReviewLink,
        customMessage: settings.customMessage,
      });

      if (result.success) {
        sent++;
        if (logId) {
          await sql`
            UPDATE review_request_logs
            SET status = 'sent', sent_at = NOW(), attempt_count = attempt_count + 1
            WHERE id = ${logId}
          `;
        }
        console.log(`[cron] Review request sent for job_log_id=${row.job_log_id}.`);
      } else {
        if (logId) {
          await sql`
            UPDATE review_request_logs
            SET status = 'failed', attempt_count = attempt_count + 1, error_message = ${result.error ?? 'Email send failed'}
            WHERE id = ${logId}
          `;
        }
        console.error(
          `[cron] Review request failed for job_log_id=${row.job_log_id}: ${result.error ?? 'unknown error'}`,
        );
      }
    }

    console.log(
      `[cron] Review dispatcher complete. Sent ${sent}, skipped ${skipped}, ` +
      `waiting ${rows.length - sent - skipped}.`,
    );
  } catch (err) {
    console.error('[cron] dispatchReviewRequests failed:', err);
  }
}

// ---------------------------------------------------------------------------
// Job 3: Appointment Reminders
// ---------------------------------------------------------------------------

interface ReminderCandidate {
  id: number;
  first_name: string;
  last_name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  service_type: string;
  preferred_date: Date;
}

interface OptOutRow {
  email: string | null;
  phone: string | null;
  opt_out_type: string;
}

function normalizePhone(value: string): string {
  return value.replace(/\D/g, '').slice(-10);
}

async function logReminder(
  appointmentId: number,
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
      ${appointmentId},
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

async function alreadySent(
  appointmentId: number,
  reminderType: ReminderType,
): Promise<Set<ReminderChannel>> {
  const rows = (await sql`
    SELECT channel
    FROM reminder_logs
    WHERE appointment_type = 'inspection'
      AND appointment_id = ${appointmentId}
      AND reminder_type = ${reminderType}
      AND success = TRUE
  `) as { channel: string }[];
  const channels = new Set<ReminderChannel>();
  for (const row of rows) {
    if (row.channel === 'email' || row.channel === 'sms') channels.add(row.channel);
  }
  return channels;
}

async function sendAppointmentReminders(type: ReminderType): Promise<void> {
  console.log(`[cron] Running ${type} appointment reminders...`);

  try {
    const settings = parseReminderSettings(await loadAppSettings());
    if (!reminderJobEnabled(settings, type)) {
      console.log(`[cron] ${type} reminders are disabled.`);
      return;
    }
    if (!settings.reminder_inspection_enabled) {
      console.log('[cron] Inspection reminders are disabled.');
      return;
    }
    if (!process.env.SENDGRID_API_KEY && !isSMSConfigured()) {
      console.log('[cron] Neither email nor SMS is configured — reminders skipped.');
      return;
    }

    const now = new Date();
    const rows = (await sql`
      SELECT
        ins.id,
        ins.first_name,
        ins.last_name,
        ins.phone,
        ins.email,
        ins.address,
        ins.city,
        ins.service_type,
        ins.preferred_date
      FROM inspection_schedules ins
      WHERE ins.status IN ('approved', 'confirmed')
        AND ins.preferred_date > NOW()
        AND ins.preferred_date <= NOW() + INTERVAL '26 hours'
      ORDER BY ins.preferred_date ASC
      LIMIT 50
    `) as ReminderCandidate[];

    if (rows.length === 0) {
      console.log('[cron] No pending appointment reminders.');
      return;
    }

    const optOutRows = (await sql`
      SELECT email, phone, opt_out_type FROM reminder_opt_outs
    `) as OptOutRow[];
    const emailOptOuts = new Set<string>();
    const phoneOptOuts = new Set<string>();
    for (const row of optOutRows) {
      const typeApplies = row.opt_out_type === 'all';
      if (row.email && (typeApplies || row.opt_out_type === 'email')) {
        emailOptOuts.add(row.email.trim().toLowerCase());
      }
      if (row.phone && (typeApplies || row.opt_out_type === 'sms')) {
        phoneOptOuts.add(normalizePhone(row.phone));
      }
    }

    const secret = unsubscribeSecret();
    let sentCount = 0;

    for (const row of rows) {
      if (classifyReminderWindow(new Date(row.preferred_date), now) !== type) continue;

      const email = (row.email ?? '').trim();
      const phone = (row.phone ?? '').trim();
      const existing = await alreadySent(row.id, type);
      const channels = planReminderChannels({
        email,
        phone,
        emailEnabled: settings.reminder_email_enabled && Boolean(process.env.SENDGRID_API_KEY),
        smsEnabled: settings.reminder_sms_enabled,
        smsConfigured: isSMSConfigured(),
        emailOptOut: email ? emailOptOuts.has(email.toLowerCase()) : false,
        smsOptOut: phone ? phoneOptOuts.has(normalizePhone(phone)) : false,
        emailAlreadyLogged: existing.has('email'),
        smsAlreadyLogged: existing.has('sms'),
      });

      if (channels.length === 0) {
        console.log(
          `[cron] No reminder channel for inspection id=${row.id} ` +
          `(customer: ${row.first_name} ${row.last_name}).`,
        );
        continue;
      }

      const customerName = `${row.first_name} ${row.last_name}`.trim();
      const appointmentDate = new Date(row.preferred_date);

      for (const channel of channels) {
        if (channel === 'email') {
          const token = secret ? createUnsubscribeToken(email, secret) : null;
          const result = await sendAppointmentReminderEmail({
            to: email,
            customerName,
            serviceType: row.service_type,
            appointmentDate,
            address: row.address,
            city: row.city,
            reminderType: type,
            unsubscribeUrl: unsubscribeUrlFor(token, BASE_URL),
          });
          await logReminder(
            row.id,
            type,
            'email',
            email,
            null,
            result.success,
            result.success ? null : result.error ?? 'Email send failed',
          );
          if (result.success) sentCount++;
          console.log(
            `[cron] ${result.success ? 'Sent' : 'Failed'} ${type} email reminder ` +
            `for inspection id=${row.id}.`,
          );
          continue;
        }

        const result = await sendAppointmentReminderSMS({
          phone,
          serviceType: row.service_type,
          appointmentDate,
          address: row.address,
          reminderType: type,
        });
        await logReminder(
          row.id,
          type,
          'sms',
          null,
          phone,
          result.success,
          result.success ? null : result.error ?? 'SMS send failed',
        );
        if (result.success) sentCount++;
        console.log(
          `[cron] ${result.success ? 'Sent' : 'Failed'} ${type} SMS reminder ` +
          `for inspection id=${row.id}.`,
        );
      }
    }

    console.log(`[cron] ${type} reminders complete. Sent ${sentCount} message(s).`);
  } catch (err) {
    console.error(`[cron] sendAppointmentReminders(${type}) failed:`, err);
  }
}

// ---------------------------------------------------------------------------
// Main scheduler
// ---------------------------------------------------------------------------

const OVERDUE_HOUR_ET = 9;
const SAME_DAY_REMINDER_HOUR_ET = 7;
const TICK_MS = 60 * 60 * 1000; // 1 hour

// Track last run dates so daily jobs fire once per day
let lastOverdueRunDate = '';
let lastReminder24hRunDate = '';
let lastReminderSameDayRunDate = '';

async function tick(): Promise<void> {
  const etHour = getEasternHour();
  const todayEt = getEasternDateKey();

  console.log(`[cron] Tick at ~${etHour}:00 ET (${todayEt})`);

  // ── 9 AM ET: overdue invoice check ──────────────────────────────────────
  if (etHour === OVERDUE_HOUR_ET) {
    const runKey = `overdue-${todayEt}`;
    if (lastOverdueRunDate !== runKey) {
      lastOverdueRunDate = runKey;
      await checkOverdueInvoices();
    }
  }

  // ── Hourly: review request dispatcher ──────────────────────────────────
  await dispatchReviewRequests();

  // ── 7 AM ET: same-day appointment reminders ────────────────────────────
  if (etHour === SAME_DAY_REMINDER_HOUR_ET) {
    const runKey = `reminder-same-day-${todayEt}`;
    if (lastReminderSameDayRunDate !== runKey) {
      lastReminderSameDayRunDate = runKey;
      await sendAppointmentReminders('same_day');
    }
  }

  // ── 4 PM ET (configurable): 24h appointment reminders ──────────────────
  let reminderHour = 16;
  try {
    reminderHour = parseReminderSettings(await loadAppSettings()).reminder_time_hour;
  } catch (err) {
    console.error('[cron] Could not read reminder hour, using 16:00 ET:', err);
  }
  if (etHour === reminderHour) {
    const runKey = `reminder-24h-${todayEt}`;
    if (lastReminder24hRunDate !== runKey) {
      lastReminder24hRunDate = runKey;
      await sendAppointmentReminders('24h');
    }
  }
}

// Run immediately on startup, then every hour
console.log('[cron] APS cron service starting...');
tick().catch((err) => console.error('[cron] Initial tick failed:', err));
setInterval(tick, TICK_MS);
