import Link from 'next/link';
import { FileText } from 'lucide-react';
import { resolvePortalAccount } from '@/lib/portal-auth';
import { loadInvoices } from '@/lib/portal-data';
import {
  formatPortalDate,
  formatPortalMoney,
  statusLabel,
} from '@/lib/portal-requests';

export const dynamic = 'force-dynamic';

export default async function PortalInvoicesPage() {
  const account = await resolvePortalAccount();
  if (!account) return null;

  const invoices = await loadInvoices(account);
  const unpaid = invoices.filter((invoice) =>
    ['sent', 'viewed', 'overdue'].includes(invoice.status.toLowerCase()),
  );
  const outstandingCents = unpaid.reduce(
    (sum, invoice) => sum + Math.round(Number.parseFloat(invoice.total) * 100),
    0,
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Invoices</h1>
        <p className="mt-1 text-sm text-slate-600">
          Billing history for {account.clientName}. Draft and voided invoices are not shown.
        </p>
      </div>

      {invoices.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <FileText className="mx-auto h-8 w-8 text-slate-400" />
          <p className="mt-2 text-sm text-slate-600">No invoices to show.</p>
        </div>
      ) : (
        <>
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <p className="text-sm text-slate-500">Outstanding balance</p>
            <p className="mt-1 text-3xl font-bold text-slate-900">
              {formatPortalMoney((outstandingCents / 100).toFixed(2))}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Pay by calling the office at{' '}
              <a href="tel:4846432225" className="font-medium text-green-700">484-643-2225</a>.
            </p>
          </div>

          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-4 py-3 text-left font-medium text-slate-600">Invoice</th>
                  <th className="hidden px-4 py-3 text-left font-medium text-slate-600 sm:table-cell">Issued</th>
                  <th className="px-4 py-3 text-left font-medium text-slate-600">Due</th>
                  <th className="px-4 py-3 text-right font-medium text-slate-600">Total</th>
                  <th className="px-4 py-3 text-left font-medium text-slate-600">Status</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoices.map((invoice) => (
                  <tr key={invoice.id}>
                    <td className="px-4 py-3 font-medium text-slate-900">{invoice.invoiceNumber}</td>
                    <td className="hidden px-4 py-3 text-slate-600 sm:table-cell">
                      {formatPortalDate(invoice.issueDate)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatPortalDate(invoice.dueDate)}</td>
                    <td className="px-4 py-3 text-right font-semibold text-slate-900">
                      {formatPortalMoney(invoice.total)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          invoice.status === 'overdue'
                            ? 'bg-red-100 text-red-700'
                            : invoice.status === 'paid'
                              ? 'bg-green-100 text-green-700'
                              : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        {statusLabel(invoice.status)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <Link
                        href={`/portal/invoices/${invoice.id}`}
                        className="text-sm font-medium text-green-700 hover:underline"
                      >
                        View
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
