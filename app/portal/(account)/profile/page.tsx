import { resolvePortalAccount } from '@/lib/portal-auth';
import { loadProfile } from '@/lib/portal-data';
import PortalProfileForm from '@/components/portal/PortalProfileForm';

export const dynamic = 'force-dynamic';

export default async function PortalProfilePage() {
  const account = await resolvePortalAccount();
  if (!account) return null;

  const profile = await loadProfile(account);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Profile</h1>
        <p className="mt-1 text-sm text-slate-600">
          Keep your contact details current so the office can reach you.
        </p>
      </div>

      {profile ? (
        <PortalProfileForm
          email={profile.email}
          firstName={profile.firstName}
          lastName={profile.lastName}
          phone={profile.phone ?? ''}
          address={profile.address ?? ''}
        />
      ) : (
        <p className="text-sm text-slate-600">Profile details are unavailable.</p>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">Service account</h2>
        <dl className="mt-3 grid gap-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium text-slate-500">Account</dt>
            <dd className="text-slate-800">{account.clientName}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">Billing email</dt>
            <dd className="text-slate-800">{account.clientEmail ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-slate-500">Billing phone</dt>
            <dd className="text-slate-800">{account.clientPhone ?? '—'}</dd>
          </div>
        </dl>
        <p className="mt-4 text-xs text-slate-500">
          To change the service property or billing contact, call the office at{' '}
          <a href="tel:4846432225" className="font-medium text-green-700">484-643-2225</a>.
        </p>
      </section>
    </div>
  );
}
