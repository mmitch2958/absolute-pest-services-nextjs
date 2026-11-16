import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-session';
import { buildInvoicePdf, invoicePdfFileName } from '@/lib/invoice-pdf';
import { loadInvoicePdfData } from '@/lib/invoice-pdf-query';

export const dynamic = 'force-dynamic';

/**
 * Server-rendered PDF for one invoice. Admin-only; the customer link has its
 * own token route. The PDF is generated on demand and never stored, so there
 * is no `pdf_url` to keep in sync and no extra object storage.
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getAdminSession();
  if (!session.userId || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const invoiceId = parseInt(id, 10);
  if (isNaN(invoiceId)) {
    return NextResponse.json({ error: 'Invalid ID' }, { status: 400 });
  }

  try {
    const data = await loadInvoicePdfData(invoiceId);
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
      },
    });
  } catch (err) {
    console.error('[admin/invoices/[id]/pdf] failed:', err);
    return NextResponse.json({ error: 'Failed to build invoice PDF' }, { status: 500 });
  }
}
