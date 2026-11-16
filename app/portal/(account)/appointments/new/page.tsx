import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { resolvePortalAccount } from '@/lib/portal-auth';
import { loadProfile } from '@/lib/portal-data';
import {
  earliestAppointmentDate,
  PORTAL_SERVICES,
  PORTAL_TIME_SLOTS,
} from '@/lib/portal-requests';
import PortalAppointmentForm from '@/components/portal/PortalAppointmentForm';

export const dynamic = 'force-dynamic';

export default async function NewPortalAppointmentPage() {
  const account = await resolvePortalAccount();
  if (!account) return null;

  const profile = await loadProfile(account);
  const earliestDate = earliestAppointmentDate(new Date());

  return (
    <div className="space-y-6">
      <Link href="/portal/appointments" className="inline-flex items-center gap-1.5 text-sm text-slate-600 hover:text-slate-900">
        <ArrowLeft className="h-4 w-4" />
        Back to appointments
      </Link>

      <div>
        <h1 className="text-2xl font-bold text-slate-900">Request an appointment</h1>
        <p className="mt-1 text-sm text-slate-600">
          Choose a preferred day and time. The office will confirm the exact arrival window.
        </p>
      </div>

      <PortalAppointmentForm
        earliestDate={earliestDate}
        services={PORTAL_SERVICES.map((service) => service.label)}
        timeSlots={[...PORTAL_TIME_SLOTS]}
        defaultAddress={profile?.address ?? ''}
        defaultCity=""
        contactEmail={account.email}
      />
    </div>
  );
}
