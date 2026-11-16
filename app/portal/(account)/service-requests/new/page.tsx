import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { resolvePortalAccount } from '@/lib/portal-auth';
import { loadProfile } from '@/lib/portal-data';
import { PORTAL_SERVICES } from '@/lib/portal-requests';
import PortalServiceRequestForm from '@/components/portal/PortalServiceRequestForm';

export const dynamic = 'force-dynamic';

export default async function NewPortalServiceRequestPage() {
  const account = await resolvePortalAccount();
  if (!account) return null;

  const profile = await loadProfile(account);

  return (
    <div className="space-y-6">
      <Link href="/portal/service-requests" className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" />
        Back to service requests
      </Link>

      <div>
        <h1 className="text-2xl font-bold text-slate-900">Report a pest problem</h1>
        <p className="mt-1 text-sm text-slate-600">
          Tell us what you are seeing and the office will follow up with a plan.
        </p>
      </div>

      <PortalServiceRequestForm
        services={PORTAL_SERVICES.map((service) => service.label)}
        defaultAddress={profile?.address ?? ''}
        contactEmail={account.email}
      />
    </div>
  );
}
