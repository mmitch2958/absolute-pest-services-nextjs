'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState } from 'react';
import {
  CalendarDays,
  FileText,
  Home,
  Loader2,
  LogOut,
  MessageSquare,
  User,
} from 'lucide-react';

const LINKS = [
  { href: '/portal', label: 'Dashboard', icon: Home },
  { href: '/portal/appointments', label: 'Appointments', icon: CalendarDays },
  { href: '/portal/service-requests', label: 'Service Requests', icon: MessageSquare },
  { href: '/portal/invoices', label: 'Invoices', icon: FileText },
  { href: '/portal/profile', label: 'Profile', icon: User },
];

export default function PortalNav({ name }: { name: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    try {
      await fetch('/api/portal/auth/logout', { method: 'POST' });
    } finally {
      router.push('/portal/login');
      router.refresh();
    }
  }

  return (
    <header className="border-b border-slate-200 bg-white">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/portal" className="text-sm font-bold text-slate-900">
            Absolute Pest Services
            <span className="ml-2 rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">
              Customer
            </span>
          </Link>
          <nav className="hidden items-center gap-1 md:flex" aria-label="Customer portal">
            {LINKS.map((link) => {
              const active =
                link.href === '/portal'
                  ? pathname === '/portal'
                  : pathname.startsWith(link.href);
              return (
                <Link
                  key={link.href}
                  href={link.href}
                  className={`rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active
                      ? 'bg-green-50 text-green-800'
                      : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-3">
          <span className="hidden text-sm text-slate-600 sm:inline">{name}</span>
          <button
            type="button"
            onClick={signOut}
            disabled={signingOut}
            className="flex items-center gap-1.5 rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
          >
            {signingOut ? <Loader2 className="h-4 w-4 animate-spin" /> : <LogOut className="h-4 w-4" />}
            Sign out
          </button>
        </div>
      </div>

      <nav className="flex gap-1 overflow-x-auto border-t border-slate-100 px-4 py-2 md:hidden" aria-label="Customer portal">
        {LINKS.map((link) => {
          const active =
            link.href === '/portal' ? pathname === '/portal' : pathname.startsWith(link.href);
          const Icon = link.icon;
          return (
            <Link
              key={link.href}
              href={link.href}
              className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium ${
                active ? 'bg-green-50 text-green-800' : 'text-slate-600'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {link.label}
            </Link>
          );
        })}
      </nav>
    </header>
  );
}
