import { NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { getPortalSession } from '@/lib/portal-session';
import { PORTAL_ROLE } from '@/lib/portal-accounts';

/**
 * Server-side resolver for the signed-in customer.
 *
 * The session stores only the user id. The client record and the account's
 * current state are read on every call, so an admin unlinking or deactivating
 * an account takes effect on the next request rather than at cookie expiry.
 */
export interface PortalAccount {
  userId: number;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  clientId: number;
  clientName: string;
  clientEmail: string | null;
  clientPhone: string | null;
}

interface PortalAccountRow {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  role: string;
  is_active_int: number;
  client_id: number;
  client_name: string;
  client_email: string | null;
  client_phone: string | null;
  client_status: string;
}

export async function resolvePortalAccount(): Promise<PortalAccount | null> {
  const session = await getPortalSession();
  if (!session.userId) return null;

  const rows = (await sql`
    SELECT u.id, u.email, u.first_name, u.last_name, u.phone, u.role,
           u.is_active::int AS is_active_int,
           c.id AS client_id, c.name AS client_name, c.email AS client_email,
           c.phone AS client_phone, c.status AS client_status
    FROM users u
    JOIN clients c ON c.user_id = u.id
    WHERE u.id = ${session.userId}
    ORDER BY c.id
    LIMIT 1
  `) as PortalAccountRow[];

  if (!rows || rows.length === 0) return null;

  const row = rows[0];
  if (row.is_active_int !== 1 || row.role !== PORTAL_ROLE) return null;
  if (row.client_status === 'inactive') return null;

  return {
    userId: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    clientId: row.client_id,
    clientName: row.client_name,
    clientEmail: row.client_email,
    clientPhone: row.client_phone,
  };
}

/**
 * Guard for portal API routes. Returns the account, or a 401 response with the
 * stale session cleared. Callers should `if (account instanceof NextResponse) return account;`.
 */
export async function requirePortalAccount(): Promise<PortalAccount | NextResponse> {
  const account = await resolvePortalAccount();
  if (account) return account;

  const session = await getPortalSession();
  if (session.userId) session.destroy();

  return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
}
