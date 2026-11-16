import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, FileDown } from 'lucide-react';
import { resolvePortalAccount } from '@/lib/portal-auth';
import { loadInvoice } from '@/lib/portal-data';
import {
  formatPortalDate,
  formatPortalMoney,
  statusLabel,
} from '@/lib/portal-requests';

export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function PortalInvoiceDetailPage({ params }: PageProps) {
  const account = await resolvePortalAccount();
  if (!account) return null;

  const { id } = await params;
  const invoiceId = Number.parseInt(id, 10);
  if (!Number.isInteger(invoiceId) || invoiceId <= 0) notFound();

  const detail = await loadInvoice(account, invoiceId);
  if (!detail) notFound();

  const { invoice, lineItems } = detail;

  return (
    <div className="space-y-6">
      <Link href="/portal/invoices" className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" />
        Back to invoices
      </Link>

      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Invoice {invoice.invoiceNumber}</h1>
            <p className="mt-1 text-sm text-slate-600">
              Issued {formatPortalDate(invoice.issueDate)} · Due {formatPortalDate(invoice.dueDate)}
            </p>
          </div>
          <div className="text-right">
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                invoice.status === 'overdue'
                  ? 'bg-red-100 text-red-700'
                  : invoice.status === 'paid'
                    ? 'bg-green-100 text-green-700'
                    : 'bg-slate-100 text-slate-700'
              }`}
            >
              {statusLabel(invoice.status)}
            </span>
            <p className="mt-2 text-2xl font-bold text-slate-900">{formatPortalMoney(invoice.total)}</p>
            {invoice.pdfUrl ? (
              <a
                href={invoice.pdfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-green-700 hover:underline"
              >
                <FileDown className="h-4 w-4" />
                Download PDF
              </a>
            ) : null}
          </div>
        </div>

        <div className="mt-6 overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-3 py-2 text-left font-medium text-slate-600">Description</th>
                <th className="px-3 py-2 text-right font-medium text-slate-600">Qty</th>
                <th className="px-3 py-2 text-right font-medium text-slate-600">Rate</th>
                <th className="px-3 py-2 text-right font-medium text-slate-600">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lineItems.map((item) => (
                <tr key={item.id}>
                  <td className="px-3 py-2 text-slate-800">
                    {item.description}
                    {item.serviceDate ? (
                      <span className="block text-xs text-slate-500">Service date: {item.serviceDate}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right text-slate-600">{item.quantity}</td>
                  <td className="px-3 py-2 text-right text-slate-600">{formatPortalMoney(item.unitRate)}</td>
                  <td className="px-3 py-2 text-right font-medium text-slate-900">
                    {formatPortalMoney(item.lineTotal)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <dl className="mt-6 ml-auto max-w-xs space-y-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-slate-600">Subtotal</dt>
            <dd className="font-medium text-slate-900">{formatPortalMoney(invoice.subtotal)}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-slate-600">Tax</dt>
            <dd className="font-medium text-slate-900">{formatPortalMoney(invoice.taxTotal)}</dd>
          </div>
          <div className="flex justify-between border-t border-slate-200 pt-2">
            <dt className="font-semibold text-slate-900">Total</dt>
            <dd className="font-bold text-slate-900">{formatPortalMoney(invoice.total)}</dd>
          </div>
        </dl>

        {invoice.notes ? (
          <div className="mt-6 rounded-lg bg-slate-50 p-4 text-sm text-slate-700">
            <p className="mb-1 text-xs font-medium text-slate-500">Notes</p>
            <p className="whitespace-pre-line">{invoice.notes}</p>
          </div>
        ) : null}

        {invoice.status !== 'paid' ? (
          <p className="mt-6 text-sm text-slate-600">
            To pay this invoice, call the office at{' '}
            <a href="tel:4846432225" className="font-medium text-green-700">484-643-2225</a>.
          </p>
        ) : (
          <p className="mt-6 text-sm text-green-700">
            Paid{invoice.paidAt ? ` on ${formatPortalDate(invoice.paidAt)}` : ''}
            {invoice.paymentMethod ? ` (${invoice.paymentMethod})` : ''}.
          </p>
        )}
      </div>
    </div>
  );
}
