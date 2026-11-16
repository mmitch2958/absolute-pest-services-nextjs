import { NextRequest, NextResponse } from 'next/server';
import { buildInvoicePdf, invoicePdfFileName } from '@/lib/invoice-pdf';
import { loadInvoicePdfDataByToken } from '@/lib/invoice-pdf-query';

export const dynamic = 'force-dynamic';

/**
 * PDF for a customer invoice link. Guarded by the same unguessable `view_token`
 * as the public invoice page; it does not change invoice status, so downloading
 * a copy never counts as the customer opening the invoice.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  if (!token || token.length < 10) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  try {
    const data = await loadInvoicePdfDataByToken(token);
    if (!data) {
      return NextResponse.json({ error: 'Not found' }, { status: 404 });
    }

    const pdf = buildInvoicePdf(data);
    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="${invoicePdfFileName(data.invoiceNumber)}"`,
        'Content-Length': String(pdf.byteLength),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex, nofollow',
      },
    });
  } catch (err) {
    console.error('[invoice/[token]/pdf] failed:', err);
    return NextResponse.json({ error: 'Failed to build invoice PDF' }, { status: 500 });
  }
}
