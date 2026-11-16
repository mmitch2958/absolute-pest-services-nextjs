import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Customer Portal',
  description: 'View your appointments, service requests and invoices.',
  robots: { index: false, follow: false },
};

export default function PortalRootLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-screen bg-slate-50">{children}</div>;
}
