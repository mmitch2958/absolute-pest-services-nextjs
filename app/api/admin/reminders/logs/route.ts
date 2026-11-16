import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-session';
import { sql } from '@/lib/db';
import { parseDeliveryLogQuery } from '@/lib/reminder-admin';

async function requireAdmin() {
  const session = await getAdminSession();
  if (!session.userId || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

/**
 * GET /api/admin/reminders/logs
 *
 * `kind=reminder` (default) lists `reminder_logs`; `kind=review` lists
 * `review_request_logs`. Both support `page`, `pageSize`, `status`, `search`,
 * `from` and `to`; reminder rows also support `channel` and `type`.
 * `total` is the count over the whole filtered set, not the loaded page.
 */
export async function GET(request: NextRequest) {
  const authError = await requireAdmin();
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const parsed = parseDeliveryLogQuery(searchParams);
    if (!parsed.ok) {
      return NextResponse.json({ error: parsed.errors[0], errors: parsed.errors }, { status: 400 });
    }

    const query = parsed.value;
    const pattern = query.search ? `%${query.search}%` : null;
    const dateFrom = query.dateFrom;
    const dateTo = query.dateTo;

    if (query.kind === 'review') {
      const status = query.status === 'all' ? null : query.status;

      const rows = (await sql`
        SELECT
          rr.id,
          rr.client_id,
          rr.job_log_id,
          rr.recipient_email,
          rr.trigger_type,
          rr.status,
          rr.scheduled_send_at,
          rr.sent_at,
          rr.attempt_count,
          rr.error_message,
          c.name AS client_name
        FROM review_request_logs rr
        LEFT JOIN clients c ON c.id = rr.client_id
        WHERE (${status}::text IS NULL OR rr.status = ${status})
          AND (${pattern}::text IS NULL OR (
                rr.recipient_email ILIKE ${pattern}
             OR c.name ILIKE ${pattern}
          ))
          AND (${dateFrom}::date IS NULL
               OR COALESCE(rr.sent_at, rr.scheduled_send_at) >= ${dateFrom}::date)
          AND (${dateTo}::date IS NULL
               OR COALESCE(rr.sent_at, rr.scheduled_send_at) < (${dateTo}::date + INTERVAL '1 day'))
        ORDER BY rr.scheduled_send_at DESC, rr.id DESC
        LIMIT ${query.pageSize} OFFSET ${query.offset}
      `) as Array<Record<string, unknown>>;

      const counted = (await sql`
        SELECT COUNT(*) AS total
        FROM review_request_logs rr
        LEFT JOIN clients c ON c.id = rr.client_id
        WHERE (${status}::text IS NULL OR rr.status = ${status})
          AND (${pattern}::text IS NULL OR (
                rr.recipient_email ILIKE ${pattern}
             OR c.name ILIKE ${pattern}
          ))
          AND (${dateFrom}::date IS NULL
               OR COALESCE(rr.sent_at, rr.scheduled_send_at) >= ${dateFrom}::date)
          AND (${dateTo}::date IS NULL
               OR COALESCE(rr.sent_at, rr.scheduled_send_at) < (${dateTo}::date + INTERVAL '1 day'))
      `) as { total: string | number }[];

      return respond('review', rows, counted, query.page, query.pageSize);
    }

    const status = query.status === 'all' ? null : query.status === 'sent';
    const channel = query.channel === 'all' ? null : query.channel;
    const type = query.type === 'all' ? null : query.type;

    const rows = (await sql`
      SELECT
        rl.id,
        rl.appointment_type,
        rl.appointment_id,
        rl.reminder_type,
        rl.channel,
        rl.recipient_email,
        rl.recipient_phone,
        rl.sent_at,
        rl.success,
        rl.error_message,
        ins.first_name,
        ins.last_name
      FROM reminder_logs rl
      LEFT JOIN inspection_schedules ins
        ON ins.id = rl.appointment_id AND rl.appointment_type = 'inspection'
      WHERE (${status}::boolean IS NULL OR rl.success = ${status}::boolean)
        AND (${channel}::text IS NULL OR rl.channel = ${channel})
        AND (${type}::text IS NULL OR rl.reminder_type = ${type})
        AND (${pattern}::text IS NULL OR (
              rl.recipient_email ILIKE ${pattern}
           OR rl.recipient_phone ILIKE ${pattern}
           OR ins.first_name ILIKE ${pattern}
           OR ins.last_name ILIKE ${pattern}
        ))
        AND (${dateFrom}::date IS NULL OR rl.sent_at >= ${dateFrom}::date)
        AND (${dateTo}::date IS NULL OR rl.sent_at < (${dateTo}::date + INTERVAL '1 day'))
      ORDER BY rl.sent_at DESC, rl.id DESC
      LIMIT ${query.pageSize} OFFSET ${query.offset}
    `) as Array<Record<string, unknown>>;

    const counted = (await sql`
      SELECT COUNT(*) AS total
      FROM reminder_logs rl
      LEFT JOIN inspection_schedules ins
        ON ins.id = rl.appointment_id AND rl.appointment_type = 'inspection'
      WHERE (${status}::boolean IS NULL OR rl.success = ${status}::boolean)
        AND (${channel}::text IS NULL OR rl.channel = ${channel})
        AND (${type}::text IS NULL OR rl.reminder_type = ${type})
        AND (${pattern}::text IS NULL OR (
              rl.recipient_email ILIKE ${pattern}
           OR rl.recipient_phone ILIKE ${pattern}
           OR ins.first_name ILIKE ${pattern}
           OR ins.last_name ILIKE ${pattern}
        ))
        AND (${dateFrom}::date IS NULL OR rl.sent_at >= ${dateFrom}::date)
        AND (${dateTo}::date IS NULL OR rl.sent_at < (${dateTo}::date + INTERVAL '1 day'))
    `) as { total: string | number }[];

    return respond('reminder', rows, counted, query.page, query.pageSize);
  } catch (err) {
    console.error('[admin/reminders/logs] GET failed:', err);
    return NextResponse.json({ error: 'Could not load delivery logs.' }, { status: 500 });
  }
}

function respond(
  kind: 'reminder' | 'review',
  rows: Array<Record<string, unknown>>,
  counted: { total: string | number }[],
  page: number,
  pageSize: number,
) {
  const total = Number(counted[0]?.total ?? 0);
  return NextResponse.json({
    kind,
    logs: rows.map((row) => {
      if (kind !== 'reminder') return row;
      const { first_name, last_name, ...rest } = row as Record<string, unknown>;
      const name = [first_name, last_name].filter(Boolean).join(' ').trim();
      return { ...rest, customer_name: name || null };
    }),
    total,
    page,
    pageSize,
    pages: Math.max(1, Math.ceil(total / pageSize)),
  });
}
