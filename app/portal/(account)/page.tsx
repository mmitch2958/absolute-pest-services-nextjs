import Link from 'next/link';
import { CalendarDays, FileText, MessageSquare, Plus } from 'lucide-react';
import { resolvePortalAccount } from '@/lib/portal-auth';
import { loadAppointments, loadInvoices, loadSummary } from '@/lib/portal-data';
import {
  formatPortalDate,
  formatPortalDateTime,
  formatPortalMoney,
  statusLabel,
} from '@/lib/portal-requests';

export const dynamic = 'force-dynamic';

const UPCOMING_STATUSES = new Set(['pending', 'scheduled', 'in-progress']);

export default async function PortalDashboardPage() {
  const account = await resolvePortalAccount();
  if (!account) return null;

  const [summary, appointments, invoices] = await Promise.all([
    loadSummary(account),
    loadAppointments(account),
    loadInvoices(account),
  ]);

  const upcoming = appointments
    .filter((appointment) => UPCOMING_STATUSES.has(appointment.status.toLowerCase()))
    .slice(0, 3);
  const unpaid = invoices
    .filter((invoice) => ['sent', 'viewed', 'overdue'].includes(invoice.status.toLowerCase()))
    .slice(0, 3);

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Welcome back, {account.firstName}</h1>
        <p className="mt-1 text-sm text-slate-600">
          Your service history, appointments and invoices for {account.clientName}.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Upcoming appointments</p>
          <p className="mt-1 text-3xl font-bold text-slate-900">{summary.upcomingCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Open requests</p>
          <p className="mt-1 text-3xl font-bold text-slate-900">{summary.openRequestsCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Completed this year</p>
          <p className="mt-1 text-3xl font-bold text-slate-900">{summary.completedThisYearCount}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <p className="text-sm text-slate-500">Outstanding balance</p>
          <p className={`mt-1 text-3xl font-bold ${summary.hasOverdue ? 'text-red-600' : 'text-slate-900'}`}>
            {formatPortalMoney(summary.outstanding)}
          </p>
          {summary.hasOverdue && <p className="mt-1 text-xs font-medium text-red-600">Past due</p>}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <CalendarDays className="h-4 w-4 text-green-700" />
              Next appointments
            </h2>
            <Link href="/portal/appointments" className="text-sm font-medium text-green-700 hover:underline">
              View all
            </Link>
          </div>
          {upcoming.length === 0 ? (
            <p className="text-sm text-slate-500">No upcoming appointments.</p>
          ) : (
            <ul className="space-y-3">
              {upcoming.map((appointment) => (
                <li
                  key={`${appointment.source}-${appointment.id}`}
                  className="rounded-lg border border-slate-100 bg-slate-50 p-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-sm font-medium text-slate-900">{appointment.serviceType}</p>
                    <span className="rounded-full bg-white px-2 py-0.5 text-xs font-medium text-slate-600">
                      {statusLabel(appointment.status)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    {formatPortalDateTime(appointment.date)}
                    {appointment.time ? ` · ${appointment.time}` : ''}
                  </p>
                  <p className="text-xs text-slate-500">
                    {appointment.address}, {appointment.city}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-semibold text-slate-900">
              <FileText className="h-4 w-4 text-green-700" />
              Invoices to pay
            </h2>
            <Link href="/portal/invoices" className="text-sm font-medium text-green-700 hover:underline">
              View all
            </Link>
          </div>
          {unpaid.length === 0 ? (
            <p className="text-sm text-slate-500">No outstanding invoices.</p>
          ) : (
            <ul className="space-y-3">
              {unpaid.map((invoice) => (
                <li key={invoice.id}>
                  <Link
                    href={`/portal/invoices/${invoice.id}`}
                    className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 bg-slate-50 p-3 hover:bg-slate-100"
                  >
                    <div>
                      <p className="text-sm font-medium text-slate-900">Invoice {invoice.invoiceNumber}</p>
                      <p className="text-xs text-slate-600">
                        Due {formatPortalDate(invoice.dueDate)}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-slate-900">
                        {formatPortalMoney(invoice.total)}
                      </p>
                      <p className={`text-xs ${invoice.status === 'overdue' ? 'text-red-600' : 'text-slate-500'}`}>
                        {statusLabel(invoice.status)}
                      </p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 text-base font-semibold text-slate-900">Quick actions</h2>
        <div className="flex flex-wrap gap-3">
          <Link
            href="/portal/appointments/new"
            className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-800"
          >
            <Plus className="h-4 w-4" />
            Request an appointment
          </Link>
          <Link
            href="/portal/service-requests/new"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            <MessageSquare className="h-4 w-4" />
            Report a pest problem
          </Link>
        </div>
      </section>
    </div>
  );
}
