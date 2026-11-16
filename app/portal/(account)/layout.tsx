import { redirect } from 'next/navigation';
import { resolvePortalAccount } from '@/lib/portal-auth';
import PortalNav from '@/components/portal/PortalNav';

export const dynamic = 'force-dynamic';

export default async function PortalAccountLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const account = await resolvePortalAccount();
  if (!account) redirect('/portal/login');

  return (
    <div className="min-h-screen bg-slate-50">
      <PortalNav name={`${account.firstName} ${account.lastName}`} />
      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6">{children}</main>
    </div>
  );
}
