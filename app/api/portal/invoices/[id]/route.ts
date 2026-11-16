import { NextRequest, NextResponse } from 'next/server';
import { requirePortalAccount } from '@/lib/portal-auth';
import { loadInvoice } from '@/lib/portal-data';

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const account = await requirePortalAccount();
  if (account instanceof NextResponse) return account;

  try {
    const { id } = await params;
    const invoiceId = Number.parseInt(id, 10);
    if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
      return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
    }

    const detail = await loadInvoice(account, invoiceId);
    if (!detail) {
      return NextResponse.json({ error: 'Invoice not found.' }, { status: 404 });
    }

    return NextResponse.json(detail, { headers: { 'Cache-Control': 'no-store' } });
  } catch (err) {
    console.error('[portal/invoices/[id]] GET error:', err);
    return NextResponse.json({ error: 'Could not load the invoice.' }, { status: 500 });
  }
}
