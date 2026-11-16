import { NextResponse } from 'next/server';
import { getPortalSession } from '@/lib/portal-session';
import { resolvePortalAccount } from '@/lib/portal-auth';

export const dynamic = 'force-dynamic';

export async function GET() {
  try {
    const account = await resolvePortalAccount();

    if (!account) {
      const session = await getPortalSession();
      if (session.userId) session.destroy();
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    return NextResponse.json(
      {
        user: {
          id: account.userId,
          email: account.email,
          firstName: account.firstName,
          lastName: account.lastName,
          phone: account.phone,
        },
        client: {
          id: account.clientId,
          name: account.clientName,
          email: account.clientEmail,
          phone: account.clientPhone,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error(
      '[portal/auth/me] GET error:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
