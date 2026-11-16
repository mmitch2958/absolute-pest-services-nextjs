import Link from 'next/link';
import { Plus } from 'lucide-react';
import { resolvePortalAccount } from '@/lib/portal-auth';
import { loadServiceRequests } from '@/lib/portal-data';
import {
  formatPortalDate,
  formatPortalMoney,
  statusLabel,
} from '@/lib/portal-requests';

export const dynamic = 'force-dynamic';

export default async function PortalServiceRequestsPage() {
  const account = await resolvePortalAccount();
  if (!account) return null;

  const requests = await loadServiceRequests(account);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Service Requests</h1>
          <p className="mt-1 text-sm text-slate-600">
            Problems you reported and the work scheduled to solve them.
          </p>
        </div>
        <Link
          href="/portal/service-requests/new"
          className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-green-800"
        >
          <Plus className="h-4 w-4" />
          New request
        </Link>
      </div>

      {requests.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-sm text-slate-600">You have no service requests.</p>
          <Link href="/portal/service-requests/new" className="mt-2 inline-block text-sm font-medium text-green-700 hover:underline">
            Report a pest problem
          </Link>
        </div>
      ) : (
        <ul className="space-y-3">
          {requests.map((request) => (
            <li key={request.id} className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-base font-semibold text-slate-900">{request.serviceType}</p>
                  <p className="text-xs text-slate-500">
                    {request.address}, {request.city} · Requested {formatPortalDate(request.createdAt)}
                  </p>
                </div>
                <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                  {statusLabel(request.status)}
                </span>
              </div>

              <p className="mt-3 whitespace-pre-line text-sm text-slate-700">{request.description}</p>

              <dl className="mt-4 grid gap-2 text-xs text-slate-600 sm:grid-cols-3">
                <div>
                  <dt className="font-medium text-slate-500">Priority</dt>
                  <dd className="capitalize">{request.priority}</dd>
                </div>
                <div>
                  <dt className="font-medium text-slate-500">Scheduled</dt>
                  <dd>{formatPortalDate(request.scheduledDate)}</dd>
                </div>
                <div>
                  <dt className="font-medium text-slate-500">Completed</dt>
                  <dd>{formatPortalDate(request.completedDate)}</dd>
                </div>
              </dl>

              {request.technicianNotes ? (
                <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-700">
                  <p className="mb-1 text-xs font-medium text-slate-500">Technician notes</p>
                  {request.technicianNotes}
                </div>
              ) : null}

              {request.finalCost || request.estimatedCost ? (
                <p className="mt-3 text-sm text-slate-700">
                  {request.finalCost ? 'Final cost: ' : 'Estimated cost: '}
                  <span className="font-semibold">{formatPortalMoney(request.finalCost ?? request.estimatedCost)}</span>
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
