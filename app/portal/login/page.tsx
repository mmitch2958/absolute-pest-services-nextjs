import { redirect } from 'next/navigation';
import { resolvePortalAccount } from '@/lib/portal-auth';
import PortalLoginForm from '@/components/portal/PortalLoginForm';

export const dynamic = 'force-dynamic';

export default async function PortalLoginPage() {
  const account = await resolvePortalAccount();
  if (account) redirect('/portal');

  return (
    <main className="flex min-h-[70vh] items-center justify-center px-4 py-16">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl">
        <div className="mb-8 text-center">
          <h1 className="text-xl font-bold text-slate-900">Absolute Pest Services</h1>
          <p className="mt-1 text-sm text-slate-500">Customer Portal</p>
        </div>
        <PortalLoginForm />
        <p className="mt-6 text-center text-xs leading-5 text-slate-500">
          Need an account or forgot your password? Call the office at{' '}
          <a className="font-medium text-green-700" href="tel:4846432225">
            484-643-2225
          </a>
          . The office creates accounts for customers.
        </p>
      </div>
    </main>
  );
}
