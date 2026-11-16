import Link from 'next/link';
import { Plus } from 'lucide-react';
import { resolvePortalAccount } from '@/lib/portal-auth';
import { loadAppointments } from '@/lib/portal-data';
import {
  formatPortalDateTime,
  statusLabel,
} from '@/lib/portal-requests';

export const dynamic = 'force-dynamic';

interface PageProps {
  searchParams: Promise<{ status?: string; source?: string; q?: string }>;
}

export default async function PortalAppointmentsPage({ searchParams }: PageProps) {
  const account = await resolvePortalAccount();
  if (!account) return null;

  const params = await searchParams;
  const status = (params.status ?? '').trim().toLowerCase();
  const source = (params.source ?? '').trim().toLowerCase();
  const query = (params.q ?? '').trim().toLowerCase();

  const appointments = await loadAppointments(account);
  const filtered = appointments.filter((appointment) => {
    if (status && appointment.status.toLowerCase() !== status) return false;
    if (source && appointment.source !== source) return false;
    if (query) {
      const haystack = `${appointment.serviceType} ${appointment.address} ${appointment.city}`.toLowerCase();
      if (!haystack.includes(query)) return false;
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Appointments</h1>
          <p className="mt-1 text-sm text-slate-600">
            Requests, scheduled visits and completed work.
          </p>
        </div>
        <Link
          href="/portal/appointments/new"
          className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-800"
        >
          <Plus className="h-4 w-4" />
          Request appointment
        </Link>
      </div>

      {params.status || params.source || params.q ? (
        <p className="text-xs text-slate-500">
          Showing {filtered.length} of {appointments.length}.{' '}
          <Link href="/portal/appointments" className="font-medium text-green-700 hover:underline">
            Clear filters
          </Link>
        </p>
      ) : null}

      <form className="flex flex-wrap items-end gap-3 rounded-xl border border-slate-200 bg-white p-4" method="get">
        <div className="min-w-[180px] flex-1">
          <label htmlFor="appointment-search" className="mb-1 block text-xs font-medium text-slate-600">
            Search
          </label>
          <input
            id="appointment-search"
            name="q"
            defaultValue={params.q ?? ''}
            placeholder="Service, address or city"
            className="h-10 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>
        <div>
          <label htmlFor="appointment-status" className="mb-1 block text-xs font-medium text-slate-600">
            Status
          </label>
          <select
            id="appointment-status"
            name="status"
            defaultValue={params.status ?? ''}
            className="h-10 rounded-lg border border-slate-300 px-3 text-sm"
          >
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="scheduled">Scheduled</option>
            <option value="in-progress">In progress</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>
        <div>
          <label htmlFor="appointment-source" className="mb-1 block text-xs font-medium text-slate-600">
            Type
          </label>
          <select
            id="appointment-source"
            name="source"
            defaultValue={params.source ?? ''}
            className="h-10 rounded-lg border border-slate-300 px-3 text-sm"
          >
            <option value="">All types</option>
            <option value="inspection">Appointment request</option>
            <option value="service">Service request</option>
          </select>
        </div>
        <button
          type="submit"
          className="h-10 rounded-lg border border-slate-300 px-4 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          Apply
        </button>
      </form>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-sm text-slate-600">No appointments match this view.</p>
          <Link href="/portal/appointments/new" className="mt-2 inline-block text-sm font-medium text-green-700 hover:underline">
            Request your first appointment
          </Link>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="px-4 py-3 text-left font-medium text-slate-600">Date</th>
                <th className="px-4 py-3 text-left font-medium text-slate-600">Service</th>
                <th className="hidden px-4 py-3 text-left font-medium text-slate-600 sm:table-cell">Location</th>
                <th className="px-4 py-3 text-left font-medium text-slate-600">Status</th>
                <th className="hidden px-4 py-3 text-left font-medium text-slate-600 lg:table-cell">Type</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((appointment) => (
                <tr key={`${appointment.source}-${appointment.id}`} className="align-top">
                  <td className="px-4 py-3 text-slate-700">
                    {formatPortalDateTime(appointment.date)}
                    {appointment.time ? <span className="block text-xs text-slate-500">{appointment.time}</span> : null}
                  </td>
                  <td className="px-4 py-3">
                    <p className="font-medium text-slate-900">{appointment.serviceType}</p>
                    {appointment.description ? (
                      <p className="mt-0.5 line-clamp-2 text-xs text-slate-500">{appointment.description}</p>
                    ) : null}
                  </td>
                  <td className="hidden px-4 py-3 text-slate-600 sm:table-cell">
                    {appointment.address}, {appointment.city}
                  </td>
                  <td className="px-4 py-3">
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                      {statusLabel(appointment.status)}
                    </span>
                  </td>
                  <td className="hidden px-4 py-3 text-xs text-slate-500 lg:table-cell">
                    {appointment.source === 'inspection' ? 'Appointment request' : 'Service request'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-slate-500">
        Appointments must be requested at least one day in advance. For an emergency, call{' '}
        <a href="tel:4846432225" className="font-medium text-green-700">484-643-2225</a>.
      </p>
    </div>
  );
}
