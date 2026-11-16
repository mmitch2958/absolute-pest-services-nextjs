'use client';

import { useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';

interface Props {
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  address: string;
}

export default function PortalProfileForm({ email, firstName, lastName, phone, address }: Props) {
  const [form, setForm] = useState({ firstName, lastName, phone, address });
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [saving, setSaving] = useState(false);

  function update(field: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
    setSaved(false);
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError('');
    setSaving(true);
    try {
      const res = await fetch('/api/portal/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not save your profile.');
        return;
      }
      setSaved(true);
    } catch {
      setError('Connection error. Try again.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5 rounded-xl border border-slate-200 bg-white p-5">
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3" role="alert">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />
          <p className="text-sm text-red-800">{error}</p>
        </div>
      )}
      {saved && (
        <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 p-3" role="status">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-green-700" />
          <p className="text-sm text-green-800">Profile saved.</p>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="profile-first-name" className="mb-1.5 block text-sm font-medium text-slate-700">
            First name
          </label>
          <input
            id="profile-first-name"
            required
            value={form.firstName}
            onChange={(event) => update('firstName', event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>
        <div>
          <label htmlFor="profile-last-name" className="mb-1.5 block text-sm font-medium text-slate-700">
            Last name
          </label>
          <input
            id="profile-last-name"
            required
            value={form.lastName}
            onChange={(event) => update('lastName', event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>
        <div>
          <label htmlFor="profile-phone" className="mb-1.5 block text-sm font-medium text-slate-700">
            Phone
          </label>
          <input
            id="profile-phone"
            type="tel"
            value={form.phone}
            onChange={(event) => update('phone', event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>
        <div>
          <label htmlFor="profile-address" className="mb-1.5 block text-sm font-medium text-slate-700">
            Mailing address
          </label>
          <input
            id="profile-address"
            value={form.address}
            onChange={(event) => update('address', event.target.value)}
            className="h-11 w-full rounded-lg border border-slate-300 px-3 text-sm"
          />
        </div>
      </div>

      <div>
        <p className="text-xs font-medium text-slate-500">Sign-in email</p>
        <p className="mt-1 text-sm text-slate-800">{email}</p>
        <p className="mt-1 text-xs text-slate-500">
          The office changes the sign-in email to keep account recovery secure.
        </p>
      </div>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-lg bg-green-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-green-800 disabled:opacity-60"
        >
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          Save changes
        </button>
      </div>
    </form>
  );
}
