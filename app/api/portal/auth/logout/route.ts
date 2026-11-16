import { NextResponse } from 'next/server';
import { getPortalSession } from '@/lib/portal-session';

export async function POST() {
  try {
    const session = await getPortalSession();
    session.destroy();
    return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error(
      '[portal/auth/logout] POST error:',
      err instanceof Error ? err.message : 'unknown error',
    );
    return NextResponse.json({ error: 'Failed to sign out' }, { status: 500 });
  }
}
