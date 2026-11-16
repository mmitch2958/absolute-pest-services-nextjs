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
import { sendReviewRequestEmail } from '../src/lib/email';
import {
  evaluateReviewRequest,
  parseReminderSettings,
  parseReviewSettings,
  reminderJobEnabled,
  type ReminderType,
} from '../src/lib/reminder-rules';
import { loadReminderContext, sendInspectionReminder } from '../src/lib/reminder-send';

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
    // Find unpaid invoices past their due date. A customer who opened the
    // invoice ("viewed") is still unpaid, so it must become overdue too.
    const overdueRows = await sql`
      SELECT id, invoice_number, status, due_date
      FROM invoices
      WHERE status IN ('sent', 'viewed')
        AND due_date < NOW()
    ` as { id: number; invoice_number: string; status: string; due_date: Date }[];

    if (overdueRows.length === 0) {
      console.log('[cron] No overdue invoices found.');
      return;
    }

    let updated = 0;

    for (const row of overdueRows) {
      // Conditional update: if an admin changed the invoice in the meantime,
      // this row is skipped instead of overwriting the newer status.
      const changed = (await sql`
        UPDATE invoices
        SET status = 'overdue', updated_at = NOW()
        WHERE id = ${row.id} AND status = ${row.status}
        RETURNING id
      `) as Array<{ id: number }>;

      if (changed.length === 0) {
        console.log(`[cron] Invoice ${row.invoice_number} changed status during the check; skipped.`);
        continue;
      }

      // Log the status change
      await sql`
        INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor, note, created_at)
        VALUES (
          ${row.id},
          ${row.status},
          'overdue',
          'system',
          ${`Auto-marked overdue: due date was ${row.due_date.toISOString()}`},
          NOW()
        )
      `;

      updated += 1;
      console.log(`[cron] Invoice ${row.invoice_number} marked overdue.`);
    }

    console.log(`[cron] Overdue invoice check complete. Updated ${updated} invoice(s).`);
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
}

async function sendAppointmentReminders(type: ReminderType): Promise<void> {
  console.log(`[cron] Running ${type} appointment reminders...`);

  try {
    const context = await loadReminderContext();
    const settings = context.settings;

    if (!reminderJobEnabled(settings, type)) {
      console.log(`[cron] ${type} reminders are disabled.`);
      return;
    }
    if (!settings.reminder_inspection_enabled) {
      console.log('[cron] Inspection reminders are disabled.');
      return;
    }
    if (!context.emailConfigured && !context.smsConfigured) {
      console.log('[cron] Neither email nor SMS is configured — reminders skipped.');
      return;
    }

    const rows = (await sql`
      SELECT ins.id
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

    let sentCount = 0;

    for (const row of rows) {
      try {
        const outcome = await sendInspectionReminder({
          inspectionId: row.id,
          reminderType: type,
          requireWindow: true,
          context,
        });

        if (outcome.skipped === 'outside_window') continue;

        if (outcome.sent.length === 0) {
          const why = outcome.suppressed.map((item) => `${item.channel}: ${item.reason}`).join('; ');
          console.log(`[cron] No reminder channel for inspection id=${row.id} (${why || 'no usable channel'}).`);
          continue;
        }

        for (const result of outcome.sent) {
          if (result.success) sentCount++;
          console.log(
            `[cron] ${result.success ? 'Sent' : 'Failed'} ${type} ${result.channel} reminder ` +
            `for inspection id=${row.id}${result.success ? '' : `: ${result.error ?? 'unknown error'}`}.`,
          );
        }
      } catch (err) {
        console.error(`[cron] Reminder for inspection id=${row.id} failed:`, err);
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
