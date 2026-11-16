import { NextResponse } from 'next/server';
import { requirePortalAccount } from '@/lib/portal-auth';
import { loadSummary } from '@/lib/portal-data';

export async function GET() {
  const account = await requirePortalAccount();
  if (account instanceof NextResponse) return account;

  try {
    const summary = await loadSummary(account);
    return NextResponse.json(
      { summary },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[portal/summary] GET error:', err);
    return NextResponse.json({ error: 'Could not load your account summary.' }, { status: 500 });
  }
}
