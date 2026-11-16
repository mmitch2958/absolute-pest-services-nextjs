'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  Search,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';

interface PortalAccountRow {
  id: number;
  email: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  is_active: boolean;
  created_at: string;
  client_id: number | null;
  client_name: string | null;
}

interface ClientOption {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
}

interface CreatedAccount {
  account: { id: number; email: string; firstName: string; lastName: string };
  client: { id: number; name: string };
  temporaryPassword: string;
}

const emptyForm = {
  clientId: '',
  email: '',
  firstName: '',
  lastName: '',
  phone: '',
};

export default function PortalAccountsPage() {
  const [accounts, setAccounts] = useState<PortalAccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [loadError, setLoadError] = useState('');

  const [form, setForm] = useState(emptyForm);
  const [clientQuery, setClientQuery] = useState('');
  const [clientOptions, setClientOptions] = useState<ClientOption[]>([]);
  const [clientSearching, setClientSearching] = useState(false);
  const [selectedClient, setSelectedClient] = useState<ClientOption | null>(null);
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState('');
  const [created, setCreated] = useState<CreatedAccount | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  const fetchAccounts = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (debouncedSearch) params.set('search', debouncedSearch);
      const res = await fetch(`/api/admin/portal-accounts?${params.toString()}`);
      if (!res.ok) throw new Error('Could not load portal accounts.');
      const data = await res.json();
      setAccounts(data.accounts || []);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Could not load portal accounts.');
    } finally {
      setLoading(false);
    }
  }, [debouncedSearch]);

  useEffect(() => {
    queueMicrotask(() => { void fetchAccounts(); });
  }, [fetchAccounts]);

  useEffect(() => {
    const query = clientQuery.trim();
    if (!query) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/admin/clients?search=${encodeURIComponent(query)}&limit=10`,
        );
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled) setClientOptions(data.clients || []);
      } finally {
        if (!cancelled) setClientSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [clientQuery]);

  function chooseClient(client: ClientOption) {
    const parts = client.name.trim().split(/\s+/);
    setForm((current) => ({
      ...current,
      clientId: String(client.id),
      email: current.email || client.email || '',
      firstName: current.firstName || parts[0] || '',
      lastName: current.lastName || (parts.length > 1 ? parts.slice(1).join(' ') : ''),
      phone: current.phone || client.phone || '',
    }));
    setSelectedClient(client);
    setClientQuery(client.name);
    setClientOptions([]);
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    setFormError('');
    setCreated(null);
    setCopied(false);

    if (!form.clientId) {
      setFormError('Select the client record for this account.');
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/admin/portal-accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: Number(form.clientId),
          email: form.email,
          firstName: form.firstName,
          lastName: form.lastName,
          phone: form.phone || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setFormError(data.error || 'Could not create the portal account.');
        return;
      }
      setCreated({
        account: data.account,
        client: data.client,
        temporaryPassword: data.temporaryPassword,
      });
      setForm(emptyForm);
      setClientQuery('');
      setSelectedClient(null);
      setLoading(true);
      await fetchAccounts();
    } catch {
      setFormError('Could not create the portal account.');
    } finally {
      setCreating(false);
    }
  }

  async function copyPassword() {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.temporaryPassword);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div>
        <h2 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-emerald-600" />
          Customer portal accounts
        </h2>
        <p className="text-sm text-slate-600 mt-1">
          Portal accounts are invitation-only. Create the account here and give the customer the
          temporary password. No email is sent automatically.
        </p>
      </div>

      {created && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 mt-0.5" />
            <div className="flex-1">
              <p className="font-medium text-emerald-900">
                Portal account created for {created.client.name}
              </p>
              <p className="text-sm text-emerald-800 mt-1">
                Share this temporary password with the customer now. It is not shown again and is
                not emailed.
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <code className="rounded bg-white px-3 py-2 text-sm font-mono border border-emerald-200 select-all">
                  {created.temporaryPassword}
                </code>
                <button
                  type="button"
                  onClick={copyPassword}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700"
                >
                  <Copy className="w-4 h-4" />
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="text-xs text-emerald-700 mt-2">
                Sign-in email: {created.account.email}
              </p>
            </div>
          </div>
        </div>
      )}

      <form onSubmit={handleCreate} className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <h3 className="font-medium text-slate-900 flex items-center gap-2">
          <UserPlus className="w-4 h-4 text-slate-500" />
          Create an account
        </h3>

        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Client record
            </label>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                value={clientQuery}
                onChange={(event) => {
                  const nextQuery = event.target.value;
                  setClientQuery(nextQuery);
                  setClientSearching(Boolean(nextQuery.trim()));
                  if (!nextQuery.trim()) setClientOptions([]);
                  if (form.clientId) {
                    setForm((current) => ({ ...current, clientId: '' }));
                    setSelectedClient(null);
                  }
                }}
                placeholder="Search clients by name or email"
                className="w-full rounded-md border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
              />
              {clientSearching && (
                <Loader2 className="w-4 h-4 animate-spin text-slate-400 absolute right-3 top-3" />
              )}
              {clientOptions.length > 0 && (
                <ul className="absolute z-10 mt-1 w-full rounded-md border border-slate-200 bg-white shadow-lg max-h-56 overflow-auto">
                  {clientOptions.map((client) => (
                    <li key={client.id}>
                      <button
                        type="button"
                        onClick={() => chooseClient(client)}
                        className="w-full px-3 py-2 text-left text-sm hover:bg-slate-50"
                      >
                        <span className="font-medium text-slate-900">{client.name}</span>
                        {client.email && (
                          <span className="text-slate-500"> · {client.email}</span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {selectedClient && (
              <p className="text-xs text-slate-500 mt-1">
                Selected: {selectedClient.name} (client #{selectedClient.id})
              </p>
            )}
          </div>

          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">First name</label>
            <input
              value={form.firstName}
              onChange={(event) => setForm({ ...form, firstName: event.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Last name</label>
            <input
              value={form.lastName}
              onChange={(event) => setForm({ ...form, lastName: event.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Email</label>
            <input
              type="email"
              value={form.email}
              onChange={(event) => setForm({ ...form, email: event.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">
              Phone <span className="text-slate-400 font-normal">(optional)</span>
            </label>
            <input
              value={form.phone}
              onChange={(event) => setForm({ ...form, phone: event.target.value })}
              className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        {formError && (
          <div className="flex items-start gap-2 rounded-md border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <AlertCircle className="w-4 h-4 mt-0.5" />
            <span>{formError}</span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={creating}
            className="inline-flex items-center gap-2 rounded-md bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-60"
          >
            {creating ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
            Create portal account
          </button>
        </div>
      </form>

      <div className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-col gap-3 border-b border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between">
          <h3 className="font-medium text-slate-900">Accounts</h3>
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              value={search}
              onChange={(event) => {
                setLoading(true);
                setSearch(event.target.value);
              }}
              placeholder="Search accounts"
              className="w-full sm:w-64 rounded-md border border-slate-300 pl-9 pr-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        {loadError && (
          <div className="p-4 text-sm text-red-700 flex items-center gap-2">
            <AlertCircle className="w-4 h-4" />
            {loadError}
          </div>
        )}

        {loading ? (
          <div className="p-8 flex items-center justify-center text-slate-500">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
        ) : accounts.length === 0 ? (
          <p className="p-6 text-sm text-slate-500">No portal accounts yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Email</th>
                  <th className="px-4 py-3">Client record</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Created</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {accounts.map((account) => (
                  <tr key={account.id}>
                    <td className="px-4 py-3 font-medium text-slate-900">
                      {account.first_name} {account.last_name}
                    </td>
                    <td className="px-4 py-3 text-slate-600">{account.email}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {account.client_name || (
                        <span className="text-amber-700">Not linked</span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                          account.is_active
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {account.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-500">
                      {new Date(account.created_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
