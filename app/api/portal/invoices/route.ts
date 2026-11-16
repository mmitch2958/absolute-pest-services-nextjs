import { NextResponse } from 'next/server';
import { requirePortalAccount } from '@/lib/portal-auth';
import { loadInvoices } from '@/lib/portal-data';

export async function GET() {
  const account = await requirePortalAccount();
  if (account instanceof NextResponse) return account;

  try {
    const invoices = await loadInvoices(account);
    return NextResponse.json(
      { invoices },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[portal/invoices] GET error:', err);
    return NextResponse.json({ error: 'Could not load your invoices.' }, { status: 500 });
  }
}
