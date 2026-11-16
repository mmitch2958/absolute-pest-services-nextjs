import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcrypt';
import { sql } from '@/lib/db';
import { getPortalSession } from '@/lib/portal-session';
import { portalAccountRefusal, validatePortalLoginInput } from '@/lib/portal-accounts';
import {
  createLoginAttemptTracker,
  loginAttemptKey,
  requestIp,
} from '@/lib/portal-login-throttle';

interface PortalUserRow {
  id: number;
  email: string;
  password: string;
  first_name: string;
  last_name: string;
  role: string;
  is_active_int: number;
}

interface PortalClientRow {
  id: number;
  name: string;
  status: string;
}

// Per-process guard. A distributed limiter is a platform concern (see PR notes).
const attempts = createLoginAttemptTracker({ maxAttempts: 5, windowMs: 15 * 60 * 1000 });

// A fixed, syntactically valid hash so an unknown email costs roughly the same
// as a wrong password and does not answer faster.
const PLACEHOLDER_HASH = `$2b$12$${'a'.repeat(53)}`;

async function compareAgainstPlaceholder(password: string): Promise<void> {
  try {
    await bcrypt.compare(password, PLACEHOLDER_HASH);
  } catch {
    // Timing padding only; the caller always answers with the generic message.
  }
}

export async function POST(request: NextRequest) {
  try {
    const parsed = validatePortalLoginInput(await request.json().catch(() => null));
    if (!parsed.ok) {
      return NextResponse.json(
        { error: parsed.error, ...(parsed.field ? { field: parsed.field } : {}) },
        { status: 400 },
      );
    }

    const { email, password } = parsed.value;
    const key = loginAttemptKey(requestIp(request.headers), email);

    if (attempts.isBlocked(key)) {
      return NextResponse.json(
        { error: 'Too many sign-in attempts. Try again later.' },
        { status: 429, headers: { 'Retry-After': String(attempts.retryAfterSeconds(key)) } },
      );
    }

    const rows = (await sql`
      SELECT id, email, password, first_name, last_name, role,
             is_active::int AS is_active_int
      FROM users
      WHERE lower(email) = ${email}
      LIMIT 1
    `) as PortalUserRow[];

    const user = rows?.[0];

    if (!user) {
      await compareAgainstPlaceholder(password);
      attempts.recordFailure(key);
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    const valid = await bcrypt.compare(password, user.password);
    if (!valid) {
      attempts.recordFailure(key);
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    const refusal = portalAccountRefusal({
      role: user.role,
      isActive: user.is_active_int === 1,
    });
    if (refusal) {
      attempts.recordFailure(key);
      return NextResponse.json({ error: refusal }, { status: 403 });
    }

    const clients = (await sql`
      SELECT id, name, status
      FROM clients
      WHERE user_id = ${user.id}
      ORDER BY id
      LIMIT 1
    `) as PortalClientRow[];

    const client = clients?.[0];
    if (!client || client.status === 'inactive') {
      attempts.recordFailure(key);
      return NextResponse.json(
        { error: 'Portal access is not available for this account.' },
        { status: 403 },
      );
    }

    const session = await getPortalSession();
    session.userId = user.id;
    session.email = user.email;
    await session.save();
    attempts.clear(key);

    return NextResponse.json(
      {
        success: true,
        user: {
          id: user.id,
          email: user.email,
          firstName: user.first_name,
          lastName: user.last_name,
        },
        client: { id: client.id, name: client.name },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error(
      '[portal/auth/login] POST error:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
