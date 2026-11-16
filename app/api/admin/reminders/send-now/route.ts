import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-session';
import { ReminderSendError, sendInspectionReminder } from '@/lib/reminder-send';
import type { ReminderChannel, ReminderType } from '@/lib/reminder-rules';

async function requireAdmin() {
  const session = await getAdminSession();
  if (!session.userId || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

/**
 * POST /api/admin/reminders/send-now
 *
 * Body: `{ inspectionId: number, reminderType?: '24h' | 'same_day',
 *          channel?: 'email' | 'sms' | 'both', force?: boolean }`
 *
 * Sends one appointment reminder outside the scheduled window, using the same
 * settings, opt-out and duplicate rules as the cron job. `force` only allows a
 * resend after an earlier successful reminder; a customer opt-out is absolute.
 */
export async function POST(request: NextRequest) {
  const authError = await requireAdmin();
  if (authError) return authError;

  let body: Record<string, unknown>;
  try {
    const parsed = await request.json();
    body = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return NextResponse.json({ error: 'Request body must be JSON.' }, { status: 400 });
  }

  const inspectionId = Number(body.inspectionId);
  if (!Number.isInteger(inspectionId) || inspectionId <= 0) {
    return NextResponse.json({ error: 'Inspection id must be a whole number.' }, { status: 400 });
  }

  const reminderTypeRaw = body.reminderType;
  let reminderType: ReminderType | undefined;
  if (reminderTypeRaw !== undefined && reminderTypeRaw !== null && reminderTypeRaw !== '') {
    if (reminderTypeRaw !== '24h' && reminderTypeRaw !== 'same_day') {
      return NextResponse.json(
        { error: 'Reminder type must be 24h or same_day.' },
        { status: 400 },
      );
    }
    reminderType = reminderTypeRaw;
  }

  const channelRaw = body.channel ?? 'both';
  if (channelRaw !== 'both' && channelRaw !== 'email' && channelRaw !== 'sms') {
    return NextResponse.json(
      { error: 'Channel must be both, email or sms.' },
      { status: 400 },
    );
  }
  const channels: ReminderChannel[] | undefined =
    channelRaw === 'both' ? undefined : [channelRaw];

  try {
    const outcome = await sendInspectionReminder({
      inspectionId,
      reminderType,
      channels,
      force: body.force === true,
    });

    const delivered = outcome.sent.some((result) => result.success);

    if (outcome.sent.length === 0) {
      const reason =
        outcome.skipped === 'already_sent'
          ? 'A reminder was already sent for this appointment. Tick "send again" to repeat it.'
          : outcome.suppressed.map((item) => item.reason).join(' ');
      return NextResponse.json(
        { ok: false, error: reason || 'Nothing was sent.', outcome },
        { status: 409 },
      );
    }

    return NextResponse.json({ ok: delivered, outcome });
  } catch (err) {
    if (err instanceof ReminderSendError) {
      const status = err.code === 'not_found' ? 404 : 503;
      return NextResponse.json({ ok: false, error: err.message }, { status });
    }
    console.error('[admin/reminders/send-now] POST failed:', err);
    return NextResponse.json({ ok: false, error: 'Could not send the reminder.' }, { status: 500 });
  }
}
