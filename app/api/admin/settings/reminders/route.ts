import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-session';
import { sql } from '@/lib/db';
import { isSMSConfigured } from '@/lib/sms';
import {
  DEFAULT_REMINDER_SETTINGS,
  DEFAULT_REVIEW_SETTINGS,
  parseReminderSettings,
  parseReviewSettings,
} from '@/lib/reminder-rules';
import {
  normalizeReminderSettings,
  normalizeReviewSettings,
  reminderSettingRows,
  reviewSettingRows,
  type SettingRow,
} from '@/lib/reminder-admin';

async function requireAdmin() {
  const session = await getAdminSession();
  if (!session.userId || session.role !== 'admin') return null;
  return session;
}

async function loadSettingRows(): Promise<SettingRow[]> {
  return (await sql`
    SELECT key, value
    FROM system_settings
    WHERE key LIKE 'reminder%' OR key LIKE 'review%'
  `) as SettingRow[];
}

/**
 * Write one key/value setting.
 *
 * The update runs first and the insert only happens when no row matched, so this
 * does not depend on a unique index over `system_settings.key` being present in
 * the live database.
 */
async function upsertSetting(row: SettingRow, userId: number): Promise<void> {
  await sql`
    WITH updated AS (
      UPDATE system_settings
      SET value = ${row.value}, updated_at = NOW(), updated_by = ${userId}
      WHERE key = ${row.key}
      RETURNING id
    )
    INSERT INTO system_settings (key, value, updated_at, updated_by)
    SELECT ${row.key}, ${row.value}, NOW(), ${userId}
    WHERE NOT EXISTS (SELECT 1 FROM updated)
  `;
}

/** GET /api/admin/settings/reminders — current values plus what delivery supports. */
export async function GET() {
  const session = await requireAdmin();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const rows = await loadSettingRows();
    return NextResponse.json({
      reminders: parseReminderSettings(rows),
      reviews: parseReviewSettings(rows),
      defaults: { reminders: DEFAULT_REMINDER_SETTINGS, reviews: DEFAULT_REVIEW_SETTINGS },
      delivery: {
        email: Boolean(process.env.SENDGRID_API_KEY),
        sms: isSMSConfigured(),
      },
    });
  } catch (err) {
    console.error('[admin/settings/reminders] GET failed:', err);
    return NextResponse.json({ error: 'Could not load reminder settings.' }, { status: 500 });
  }
}

/**
 * PUT /api/admin/settings/reminders
 *
 * Body: `{ reminders?: ReminderSettings, reviews?: ReviewSettings }`.
 * Only the sections present in the body are written. Invalid values are refused
 * as a whole so a partly-saved form never leaves the cron jobs half configured.
 */
export async function PUT(request: NextRequest) {
  const session = await requireAdmin();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Request body must be JSON.' }, { status: 400 });
  }

  const payload = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const hasReminders = Object.prototype.hasOwnProperty.call(payload, 'reminders');
  const hasReviews = Object.prototype.hasOwnProperty.call(payload, 'reviews');

  if (!hasReminders && !hasReviews) {
    return NextResponse.json(
      { error: 'Send a reminders section, a reviews section, or both.' },
      { status: 400 },
    );
  }

  const errors: string[] = [];
  const rows: SettingRow[] = [];

  if (hasReminders) {
    const result = normalizeReminderSettings(payload.reminders);
    if (result.ok) rows.push(...reminderSettingRows(result.value));
    else errors.push(...result.errors);
  }

  if (hasReviews) {
    const result = normalizeReviewSettings(payload.reviews);
    if (result.ok) rows.push(...reviewSettingRows(result.value));
    else errors.push(...result.errors);
  }

  if (errors.length > 0) {
    return NextResponse.json({ error: 'Some settings are not valid.', errors }, { status: 400 });
  }

  try {
    for (const row of rows) {
      await upsertSetting(row, session.userId as number);
    }

    const saved = await loadSettingRows();
    return NextResponse.json({
      ok: true,
      reminders: parseReminderSettings(saved),
      reviews: parseReviewSettings(saved),
    });
  } catch (err) {
    console.error('[admin/settings/reminders] PUT failed:', err);
    return NextResponse.json({ error: 'Could not save reminder settings.' }, { status: 500 });
  }
}
