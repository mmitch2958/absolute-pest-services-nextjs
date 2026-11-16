import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcrypt';
import { getAdminSession } from '@/lib/admin-session';
import { sql } from '@/lib/db';
import {
  generateTemporaryPassword,
  validatePortalAccountInput,
} from '@/lib/portal-accounts';

async function requireAdmin() {
  const session = await getAdminSession();
  if (!session.userId || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

interface PortalAccountListRow {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  is_active: boolean;
  created_at: string;
  client_id: number | null;
  client_name: string | null;
  _total: string;
}

/**
 * GET — list customer portal accounts and their linked client record.
 * Read-only; used by the admin portal-accounts screen.
 */
export async function GET(request: NextRequest) {
  const authError = await requireAdmin();
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);
    const search = (searchParams.get('search') || '').trim();
    const searchPattern = search ? `%${search}%` : null;

    const rows = (await sql`
      SELECT u.id, u.email, u.first_name, u.last_name, u.phone, u.is_active,
             u.created_at, c.id AS client_id, c.name AS client_name,
             COUNT(*) OVER() AS _total
      FROM users u
      LEFT JOIN clients c ON c.user_id = u.id
      WHERE u.role = 'user'
        AND (${searchPattern}::text IS NULL
             OR u.email ILIKE ${searchPattern}
             OR u.first_name ILIKE ${searchPattern}
             OR u.last_name ILIKE ${searchPattern}
             OR c.name ILIKE ${searchPattern})
      ORDER BY u.created_at DESC, u.id DESC
      LIMIT 200
    `) as PortalAccountListRow[];

    const total = rows.length > 0 ? Number.parseInt(rows[0]._total, 10) : 0;
    const accounts = rows.map(({ _total, ...row }) => row);

    return NextResponse.json(
      { accounts, total },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error(
      '[admin/portal-accounts] GET error:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return NextResponse.json({ error: 'Failed to load portal accounts' }, { status: 500 });
  }
}

/**
 * POST — create one customer portal account for an existing client record.
 *
 * Invitation-only: there is no public registration route. The response carries
 * the temporary password exactly once; it is not logged, stored in plain text,
 * or emailed. The administrator hands it to the customer.
 */
export async function POST(request: NextRequest) {
  const authError = await requireAdmin();
  if (authError) return authError;

  try {
    const parsed = validatePortalAccountInput(await request.json().catch(() => null));
    if (!parsed.ok) {
      return NextResponse.json(
        { error: parsed.error, ...(parsed.field ? { field: parsed.field } : {}) },
        { status: 400 },
      );
    }

    const { email, firstName, lastName, phone, clientId } = parsed.value;

    const clientRows = (await sql`
      SELECT id, name, user_id
      FROM clients
      WHERE id = ${clientId}
      LIMIT 1
    `) as Array<{ id: number; name: string; user_id: number | null }>;

    if (!clientRows || clientRows.length === 0) {
      return NextResponse.json({ error: 'Client not found.' }, { status: 404 });
    }
    if (clientRows[0].user_id !== null) {
      return NextResponse.json(
        {
          error: 'This client already has a portal account.',
          code: 'CLIENT_ALREADY_LINKED',
        },
        { status: 409 },
      );
    }

    const existing = (await sql`
      SELECT id FROM users WHERE lower(email) = ${email} LIMIT 1
    `) as Array<{ id: number }>;

    if (existing && existing.length > 0) {
      return NextResponse.json(
        { error: 'An account with this email already exists.', code: 'EMAIL_EXISTS' },
        { status: 409 },
      );
    }

    const temporaryPassword = generateTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, 12);

    const inserted = (await sql`
      INSERT INTO users (email, password, first_name, last_name, phone, role)
      VALUES (${email}, ${passwordHash}, ${firstName}, ${lastName}, ${phone}, 'user')
      RETURNING id, email, first_name, last_name
    `) as Array<{ id: number; email: string; first_name: string; last_name: string }>;

    const user = inserted?.[0];
    if (!user) {
      return NextResponse.json({ error: 'Could not create the portal account.' }, { status: 500 });
    }

    // Link only if the client is still unlinked; a concurrent request must not
    // be overwritten. On failure the fresh user row is removed again.
    const linked = (await sql`
      UPDATE clients
      SET user_id = ${user.id}, updated_at = NOW()
      WHERE id = ${clientId} AND user_id IS NULL
      RETURNING id, name
    `) as Array<{ id: number; name: string }>;

    if (!linked || linked.length === 0) {
      try {
        await sql`DELETE FROM users WHERE id = ${user.id}`;
      } catch (cleanupError) {
        console.error(
          '[admin/portal-accounts] POST cleanup failed:',
          cleanupError instanceof Error ? cleanupError.message : 'unknown error',
        );
      }
      return NextResponse.json(
        {
          error: 'This client already has a portal account.',
          code: 'CLIENT_ALREADY_LINKED',
        },
        { status: 409 },
      );
    }

    return NextResponse.json(
      {
        success: true,
        account: {
          id: user.id,
          email: user.email,
          firstName: user.first_name,
          lastName: user.last_name,
        },
        client: { id: linked[0].id, name: linked[0].name },
        temporaryPassword,
      },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';

    if (code === '23505') {
      return NextResponse.json(
        { error: 'An account with this email already exists.', code: 'EMAIL_EXISTS' },
        { status: 409 },
      );
    }

    console.error(
      '[admin/portal-accounts] POST error:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return NextResponse.json({ error: 'Could not create the portal account.' }, { status: 500 });
  }
}
