import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-session';
import { sql } from '@/lib/db';
import {
  InvoiceTransitionError,
  isInvoiceStatus,
  normalizeAmount,
  planInvoiceTransition,
  type InvoiceStatus,
} from '@/lib/invoice-lifecycle';

async function requireAdmin() {
  const session = await getAdminSession();
  if (!session.userId || session.role !== 'admin') {
    return { response: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }), session: null };
  }
  return { response: null, session };
}

function badRequest(code: string, message: string, status: 400 | 409 = 400) {
  return NextResponse.json({ error: message, code }, { status });
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;

  try {
    const { id } = await params;
    const invoiceId = parseInt(id, 10);
    if (isNaN(invoiceId)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 });
    }

    const rows = await sql`
      SELECT
        i.*,
        c.id   AS client_id,
        c.name AS client_name
      FROM invoices i
      JOIN clients c ON c.id = i.client_id
      WHERE i.id = ${invoiceId}
      LIMIT 1
    `;

    if (!rows || rows.length === 0) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const lineItems = await sql`
      SELECT * FROM invoice_line_items
      WHERE invoice_id = ${invoiceId}
      ORDER BY sort_order ASC
    `;

    return NextResponse.json({ invoice: rows[0], lineItems });
  } catch (err) {
    console.error('[admin/invoices/[id]] GET error:', err);
    return NextResponse.json({ error: 'Failed to load invoice' }, { status: 500 });
  }
}

const TEXT_FIELDS = [
  { column: 'notes', max: 2000 },
  { column: 'payment_note', max: 500 },
  { column: 'payment_method', max: 40 },
] as const;

/**
 * Updates an invoice. Status changes go through the SC-INV-001 state machine:
 * illegal moves answer 409, a void needs a reason, and the timestamps that
 * belong to a status are written by the server, not by the caller.
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdmin();
  if (auth.response) return auth.response;
  const session = auth.session!;

  try {
    const { id } = await params;
    const invoiceId = parseInt(id, 10);
    if (isNaN(invoiceId)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 });
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return badRequest('INVALID_BODY', 'The request body must be a JSON object.');
    }

    const rows = (await sql`
      SELECT *
      FROM invoices
      WHERE id = ${invoiceId}
      LIMIT 1
    `) as Array<Record<string, unknown> & { id: number; status: string; total: string; payment_amount: string | null }>;

    if (rows.length === 0) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const current = rows[0];
    if (!isInvoiceStatus(current.status)) {
      return badRequest(
        'INVALID_STATUS',
        `Invoice ${invoiceId} has an unrecognized stored status "${current.status}".`,
      );
    }
    const currentStatus: InvoiceStatus = current.status;

    const updates: Record<string, unknown> = {};

    for (const field of TEXT_FIELDS) {
      const raw = (body as Record<string, unknown>)[field.column];
      if (raw === undefined) continue;
      if (raw !== null && typeof raw !== 'string') {
        return badRequest('INVALID_FIELD', `${field.column} must be text.`);
      }
      if (typeof raw === 'string' && raw.length > field.max) {
        return badRequest('INVALID_FIELD', `${field.column} must be ${field.max} characters or fewer.`);
      }
      updates[field.column] = raw;
    }

    // Payment amount may be sent with or without a status change.
    if ((body as Record<string, unknown>).payment_amount !== undefined) {
      const raw = (body as Record<string, unknown>).payment_amount;
      if (raw !== null && raw !== '' && typeof raw !== 'string' && typeof raw !== 'number') {
        return badRequest('INVALID_PAYMENT_AMOUNT', 'The payment amount must be a number.');
      }
      const normalized = normalizeAmount(raw as string | number | null);
      if (raw !== null && raw !== '' && normalized === null) {
        return badRequest('INVALID_PAYMENT_AMOUNT', 'The payment amount must be a number of 0 or more.');
      }
      updates.payment_amount = normalized;
    }

    let changedStatus = false;
    let planNote: string | null = null;

    if ((body as Record<string, unknown>).status !== undefined) {
      const nextStatus = (body as Record<string, unknown>).status;
      if (!isInvoiceStatus(nextStatus)) {
        return badRequest(
          'INVALID_STATUS',
          `Unknown invoice status "${String(nextStatus)}". Expected one of: draft, sent, viewed, overdue, paid, void.`,
        );
      }

      let plan;
      try {
        plan = planInvoiceTransition({
          current: currentStatus,
          next: nextStatus,
          voidReason: (body as Record<string, unknown>).void_reason as string | null | undefined,
          paymentAmount: (body as Record<string, unknown>).payment_amount as string | number | null | undefined,
          total: current.total,
        });
      } catch (err) {
        if (err instanceof InvoiceTransitionError) {
          return badRequest(err.code, err.message, err.status as 400 | 409);
        }
        throw err;
      }

      if (!plan.unchanged) {
        changedStatus = true;
        planNote = plan.note;
        updates.status = plan.to;
        if (plan.voidReason !== null) updates.void_reason = plan.voidReason;
        if (plan.paymentAmount !== null) updates.payment_amount = plan.paymentAmount;
        for (const stamp of plan.stamps) {
          // COALESCE keeps the first time an invoice entered a status.
          updates[stamp] = { raw: `COALESCE(${stamp}, NOW())` };
        }
      }
    }

    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ invoice: current, changed: false, unchanged: true });
    }

    const columns = Object.keys(updates);
    const values: unknown[] = [];
    const assignments: string[] = [];

    columns.forEach((column) => {
      const value = updates[column] as unknown;
      if (value && typeof value === 'object' && 'raw' in (value as Record<string, unknown>)) {
        assignments.push(`${column} = ${(value as { raw: string }).raw}`);
        return;
      }
      values.push(value);
      assignments.push(`${column} = $${values.length}`);
    });

    const idParam = values.length + 1;
    const fromParam = values.length + 2;
    const query =
      `UPDATE invoices SET ${assignments.join(', ')}, updated_at = NOW() ` +
      `WHERE id = $${idParam} AND status = $${fromParam} RETURNING *`;

    const result = (await sql.query(query, [...values, invoiceId, currentStatus])) as Array<Record<string, unknown>>;

    if (!result || result.length === 0) {
      const after = (await sql`
        SELECT status FROM invoices WHERE id = ${invoiceId} LIMIT 1
      `) as Array<{ status: string }>;
      if (after.length === 0) {
        return NextResponse.json({ error: 'Not found' }, { status: 404 });
      }
      return badRequest(
        'STATUS_CONFLICT',
        `Invoice status changed to "${after[0].status}" while this request was in flight. Reload the invoice and try again.`,
        409,
      );
    }

    if (changedStatus) {
      await sql`
        INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor, note)
        VALUES (${invoiceId}, ${currentStatus}, ${result[0].status}, ${'admin:' + session.userId}, ${planNote})
      `;
    }

    return NextResponse.json({ invoice: result[0], changed: changedStatus, previousStatus: currentStatus });
  } catch (err) {
    console.error('[admin/invoices/[id]] PATCH error:', err);
    return NextResponse.json({ error: 'Failed to update invoice' }, { status: 500 });
  }
}
