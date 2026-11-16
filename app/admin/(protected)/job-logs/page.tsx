'use client';

import { useState, useEffect, useCallback } from 'react';
import { Search, Loader2, ClipboardList, ChevronDown, ChevronUp, Trash2, MapPin, User, Calendar, DollarSign, FileText, Package, ExternalLink, Camera } from 'lucide-react';
import InvoicePrompt from '@/components/admin/InvoicePrompt';

interface JobLog {
  id: number;
  customer_name: string;
  client_id: number | null;
  client_name: string | null;
  site_location: string;
  site_address: string | null;
  serviced_area: string;
  work_performed: string;
  job_date: string;
  status: string;
  priority: string | null;
  admin_notes: string | null;
  employee_id: number | null;
  employee_name: string | null;
  amount: string | null;
  materials: unknown;
  created_at: string;
}

interface ClientOption { id: number; name: string; }

interface JobLogInvoice {
  id: number;
  invoiceNumber: string;
  status: string;
  total: string;
}

const statusColors: Record<string, string> = {
  scheduled: 'bg-blue-100 text-blue-700 border-blue-200',
  in_progress: 'bg-yellow-100 text-yellow-700 border-yellow-200',
  completed: 'bg-green-100 text-green-700 border-green-200',
  invoiced: 'bg-orange-100 text-orange-700 border-orange-200',
  paid: 'bg-purple-100 text-purple-700 border-purple-200',
  cancelled: 'bg-gray-100 text-gray-500 border-gray-200',
};

const invoiceStatusColors: Record<string, string> = {
  draft: 'bg-gray-100 text-gray-700',
  sent: 'bg-blue-100 text-blue-700',
  viewed: 'bg-indigo-100 text-indigo-700',
  paid: 'bg-green-100 text-green-700',
  overdue: 'bg-red-100 text-red-700',
  void: 'bg-gray-100 text-gray-400',
};

const validStatuses = ['scheduled', 'in_progress', 'completed', 'invoiced', 'paid', 'cancelled'];

/** Rows per request. The API caps this at 100; totals come from the server. */
const PAGE_SIZE = 50;

function formatStatus(s: string) {
  return s.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function formatDate(d: string) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatMaterials(materials: unknown): string | null {
  if (!isRecord(materials)) return null;
  if (materials.type === 'product') {
    const name = typeof materials.productName === 'string' ? materials.productName : '';
    const volume = materials.volume == null ? '' : String(materials.volume);
    const unit = typeof materials.unit === 'string' ? materials.unit : '';
    const vol = volume ? ` — ${volume} ${unit}` : '';
    return `${name}${vol}`;
  }
  if (materials.type === 'supplies' && Array.isArray(materials.items) && materials.items.length > 0) {
    return materials.items.filter(isRecord).map((item) => {
      const name = typeof item.name === 'string' ? item.name : '';
      const quantity = item.quantity == null ? '' : String(item.quantity);
      return `${name}${quantity ? ` ×${quantity}` : ''}`;
    }).join(', ');
  }
  return null;
}

function JobLogPhotoStrip({ logId }: { logId: number }) {
  const [photos, setPhotos] = useState<Array<{ id: number; url: string; caption: string | null }>>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    // The strip is mounted per expanded row, so its initial state is already
    // loading; no synchronous reset is needed when the row opens.
    fetch(`/api/admin/job-logs/${logId}/photos`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled) return;
        if (data?.success) setPhotos(data.photos || []);
        else setFailed(true);
      })
      .catch(() => { if (!cancelled) setFailed(true); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [logId]);

  if (loading) return <p className="text-xs text-slate-400">Loading photos…</p>;
  if (failed) return <p className="text-xs text-slate-400">Photos could not be loaded.</p>;
  if (photos.length === 0) return <p className="text-xs text-slate-400">No photos attached.</p>;

  return (
    <div className="grid grid-cols-5 gap-2">
      {photos.map((photo) => (
        <a key={photo.id} href={photo.url} target="_blank" rel="noreferrer" className="block" title={photo.caption || 'Job photo'}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={photo.url}
            alt={photo.caption || 'Job photo'}
            className="w-full h-16 object-cover rounded-md border border-slate-200 bg-white"
          />
        </a>
      ))}
    </div>
  );
}

function RowDetail({ log, clients, onStatusChange, onClientChange, onDelete, onInvoiceGenerated }: {
  log: JobLog;
  clients: ClientOption[];
  onStatusChange: (id: number, status: string) => Promise<void>;
  onClientChange: (id: number, clientId: number | null) => Promise<void>;
  onDelete: (id: number) => Promise<void>;
  onInvoiceGenerated: (invoiceId: number) => void;
}) {
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [clientSaving, setClientSaving] = useState(false);
  const [adminNotes, setAdminNotes] = useState(log.admin_notes || '');
  const [notesSaving, setNotesSaving] = useState(false);
  const [showInvoicePrompt, setShowInvoicePrompt] = useState(false);
  const [existingInvoice, setExistingInvoice] = useState<JobLogInvoice | null>(null);
  const [checkingInvoice, setCheckingInvoice] = useState(
    log.status === 'completed' || log.status === 'invoiced',
  );
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState('');

  const checkExistingInvoice = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/invoices?jobLogId=${log.id}`);
      const data = await res.json();
      const invoices: JobLogInvoice[] = data.invoices || [];
      if (invoices.length > 0) {
        setExistingInvoice(invoices[0]);
      } else {
        setExistingInvoice(null);
      }
    } catch {}
    finally { setCheckingInvoice(false); }
  }, [log.id]);

  useEffect(() => {
    if (log.status === 'completed' || log.status === 'invoiced') {
      queueMicrotask(() => { void checkExistingInvoice(); });
    }
  }, [checkExistingInvoice, log.status]);

  async function handleStatus(newStatus: string) {
    const wasCompleted = log.status === 'completed';
    if (newStatus === 'completed' || newStatus === 'invoiced') {
      setCheckingInvoice(true);
    }
    setSaving(true);
    try {
      await onStatusChange(log.id, newStatus);
      if (newStatus === 'completed' && wasCompleted === false) {
        setShowInvoicePrompt(true);
      }
    } finally { setSaving(false); }
  }

  async function handleDelete() {
    if (!confirm(`Delete job log for "${log.customer_name}"? This cannot be undone.`)) return;
    setDeleting(true);
    try { await onDelete(log.id); } finally { setDeleting(false); }
  }

  async function handleSaveNotes() {
    setNotesSaving(true);
    try {
      await fetch(`/api/admin/job-logs/${log.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adminNotes }),
      });
    } finally { setNotesSaving(false); }
  }

  async function handleGenerateInvoice() {
    setGenerating(true);
    setGenerateError('');
    try {
      const dueDate = new Date();
      dueDate.setDate(dueDate.getDate() + 30);
      const res = await fetch(`/api/admin/invoices/from-job/${log.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dueDate: dueDate.toISOString() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setGenerateError(data.message || 'Failed to generate invoice.');
        return;
      }
      setShowInvoicePrompt(false);
      setExistingInvoice({ id: data.invoice.id, invoiceNumber: data.invoice.invoiceNumber, status: data.invoice.status, total: data.invoice.total });
      onInvoiceGenerated(data.invoice.id);
    } catch {
      setGenerateError('Failed to generate invoice. Please try again.');
    } finally { setGenerating(false); }
  }

  const materialsStr = formatMaterials(log.materials);

  return (
    <div className="bg-slate-50 border-t border-slate-200 px-4 py-4 grid grid-cols-1 md:grid-cols-2 gap-4">
      <div className="space-y-3">
        <div>
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 flex items-center gap-1"><FileText className="w-3 h-3" />Work Performed</p>
          <p className="text-sm text-slate-800 whitespace-pre-wrap">{log.work_performed}</p>
        </div>
        {materialsStr && (
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 flex items-center gap-1"><Package className="w-3 h-3" />Materials Used</p>
            <p className="text-sm text-slate-800">{materialsStr}</p>
          </div>
        )}
        {log.site_address && (
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Site Address</p>
            <p className="text-sm text-slate-800">{log.site_address}</p>
          </div>
        )}

        {/* Invoice History Section */}
        {(log.status === 'completed' || log.status === 'invoiced') && (
          <div>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 flex items-center gap-1"><FileText className="w-3 h-3" />Invoice</p>
            {checkingInvoice ? (
              <div className="flex items-center gap-1.5 text-xs text-slate-400">
                <Loader2 className="w-3 h-3 animate-spin" />Checking...
              </div>
            ) : existingInvoice ? (
              <div className="flex items-center gap-2">
                <span className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium ${invoiceStatusColors[existingInvoice.status] || 'bg-gray-100 text-gray-700'}`}>
                  {existingInvoice.invoiceNumber}
                </span>
                <a
                  href={`/admin/invoices/${existingInvoice.id}/preview`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-xs text-green-700 font-medium hover:text-green-900"
                >
                  View <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            ) : (
              <p className="text-xs text-slate-400">No invoice linked</p>
            )}
          </div>
        )}
      </div>

      <div className="space-y-3">
        {/* Invoice Prompt */}
        {showInvoicePrompt && (
          <InvoicePrompt
            jobLogId={log.id}
            existingInvoiceId={existingInvoice?.id}
            existingInvoiceNumber={existingInvoice?.invoiceNumber}
            onGenerated={(invoiceId) => {
              setShowInvoicePrompt(false);
              onInvoiceGenerated(invoiceId);
            }}
            onDismiss={() => setShowInvoicePrompt(false)}
          />
        )}

        {/* Generate Invoice Button */}
        {(log.status === 'completed' || log.status === 'invoiced') && !showInvoicePrompt && (
          <div className="flex gap-2">
            {existingInvoice ? (
              <a
                href={`/admin/invoices/${existingInvoice.id}/preview`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-green-600 rounded-lg hover:bg-green-700 transition-colors"
              >
                <FileText className="w-3 h-3" />
                View Invoice #{existingInvoice.invoiceNumber}
              </a>
            ) : (
              <button
                onClick={handleGenerateInvoice}
                disabled={generating}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-green-600 rounded-lg hover:bg-green-700 disabled:opacity-50 transition-colors"
              >
                {generating ? <Loader2 className="w-3 h-3 animate-spin" /> : <FileText className="w-3 h-3" />}
                {generating ? 'Creating...' : 'Generate Invoice'}
              </button>
            )}
            {generateError && (
              <p className="text-xs text-red-600">{generateError}</p>
            )}
          </div>
        )}

        <div>
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 flex items-center gap-1"><User className="w-3 h-3" />Linked Client</p>
          <select
            value={log.client_id ?? ''}
            disabled={clientSaving}
            onChange={(e) => {
              const v = e.target.value;
              setClientSaving(true);
              onClientChange(log.id, v === '' ? null : parseInt(v, 10)).finally(() => setClientSaving(false));
            }}
            className="w-full text-sm border border-slate-300 rounded-md px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-green-500/50"
          >
            <option value="">— No linked client —</option>
            {clients.map(c => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <p className="text-xs text-slate-400 mt-1">Linking a client lets invoices from this job appear in the client&apos;s account.</p>
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Update Status</p>
          <div className="flex flex-wrap gap-1.5">
            {validStatuses.map(s => (
              <button
                key={s}
                disabled={saving || log.status === s}
                onClick={() => handleStatus(s)}
                className={`text-xs px-2.5 py-1 rounded-full border font-medium transition-colors disabled:opacity-50 ${
                  log.status === s
                    ? (statusColors[s] || 'bg-gray-100 text-gray-500 border-gray-200') + ' ring-2 ring-offset-1 ring-current'
                    : 'bg-white text-slate-600 border-slate-300 hover:bg-slate-100'
                }`}
              >
                {saving && log.status !== s ? '' : formatStatus(s)}
              </button>
            ))}
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1 flex items-center gap-1">
            <Camera className="w-3 h-3" /> Photos
          </p>
          <JobLogPhotoStrip logId={log.id} />
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Admin Notes</p>
          <textarea
            value={adminNotes}
            onChange={e => setAdminNotes(e.target.value)}
            rows={3}
            className="w-full text-sm border border-slate-300 rounded-md p-2 resize-none focus:outline-none focus:ring-2 focus:ring-green-500/50"
            placeholder="Internal notes..."
          />
          <button
            onClick={handleSaveNotes}
            disabled={notesSaving}
            className="mt-1 text-xs px-3 py-1.5 bg-green-600 text-white rounded-md hover:bg-green-700 disabled:opacity-50"
          >
            {notesSaving ? 'Saving…' : 'Save Notes'}
          </button>
        </div>

        <div className="flex justify-end pt-1">
          <button
            onClick={handleDelete}
            disabled={deleting}
            className="flex items-center gap-1.5 text-xs px-3 py-1.5 text-red-600 border border-red-200 rounded-md hover:bg-red-50 disabled:opacity-50"
          >
            {deleting ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}

export default function JobLogsPage() {
  const [logs, setLogs] = useState<JobLog[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [jobInvoiceMap, setJobInvoiceMap] = useState<Record<number, JobLogInvoice>>({});
  const [page, setPage] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [totalAmount, setTotalAmount] = useState('0');
  const [pageSize, setPageSize] = useState(PAGE_SIZE);

  const fetchLogs = useCallback(async (
    params: { search: string; status: string; dateFrom: string; dateTo: string },
    targetPage = 1,
  ) => {
    try {
      const qs = new URLSearchParams();
      if (params.search) qs.set('search', params.search);
      if (params.status) qs.set('status', params.status);
      if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
      if (params.dateTo) qs.set('dateTo', params.dateTo);
      qs.set('page', String(targetPage));
      qs.set('limit', String(PAGE_SIZE));
      const res = await fetch(`/api/admin/job-logs?${qs}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Failed to load job logs.');
      setLogs(data.logs || []);
      setTotalCount(data.summary?.total ?? 0);
      setTotalAmount(String(data.summary?.totalAmount ?? '0'));
      setPageSize(data.pagination?.limit ?? PAGE_SIZE);
      setTotalPages(data.pagination?.totalPages ?? 0);
      setPage(data.pagination?.page ?? targetPage);
    } catch (err) {
      setLogs([]);
      setTotalCount(0);
      setTotalPages(0);
      setTotalAmount('0');
      setError(err instanceof Error ? err.message : 'Failed to load job logs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void fetchLogs({ search: '', status: '', dateFrom: '', dateTo: '' }, 1);
    });
  }, [fetchLogs]);

  // Fetch clients once for the link-client selector
  useEffect(() => {
    async function fetchClients() {
      try {
        const res = await fetch('/api/admin/clients?limit=200');
        const data = await res.json();
        setClients(data.clients || []);
      } catch {}
    }
    fetchClients();
  }, []);

  // Fetch invoices for all expanded or invoiced logs to show invoice column
  useEffect(() => {
    async function fetchInvoicesForLogs() {
      const relevantIds = logs.filter(l => l.status === 'invoiced' || l.status === 'completed').map(l => l.id);
      if (relevantIds.length === 0) return;
      const newMap: Record<number, JobLogInvoice> = {};
      for (const id of relevantIds) {
        try {
          const res = await fetch(`/api/admin/invoices?jobLogId=${id}`);
          const data = await res.json();
          const invs: JobLogInvoice[] = data.invoices || [];
          if (invs.length > 0) {
            newMap[id] = invs[0];
          }
        } catch {}
      }
      setJobInvoiceMap(prev => ({ ...prev, ...newMap }));
    }
    fetchInvoicesForLogs();
  }, [logs]);

  async function handleStatusChange(id: number, status: string) {
    const res = await fetch(`/api/admin/job-logs/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
    if (!res.ok) throw new Error('Update failed');
    setLogs(prev => prev.map(l => l.id === id ? { ...l, status } : l));
  }

  async function handleClientChange(id: number, clientId: number | null) {
    const res = await fetch(`/api/admin/job-logs/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId }),
    });
    if (!res.ok) throw new Error('Client link failed');
    const client = clients.find(c => c.id === clientId);
    setLogs(prev => prev.map(l => l.id === id ? { ...l, client_id: clientId, client_name: client?.name ?? null } : l));
  }

  async function handleDelete(id: number) {
    const res = await fetch(`/api/admin/job-logs/${id}`, { method: 'DELETE' });
    if (!res.ok) throw new Error('Delete failed');
    setLogs(prev => prev.filter(l => l.id !== id));
    if (expandedId === id) setExpandedId(null);
    // Reload so the entry count, amount total and page bounds stay exact.
    setLoading(true);
    setError('');
    await fetchLogs({ search, status: statusFilter, dateFrom, dateTo }, page);
  }

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');
    fetchLogs({ search, status: statusFilter, dateFrom, dateTo }, 1);
  }

  function handleInvoiceGenerated(invoiceId: number) {
    void invoiceId;
    // Refresh expanded log
    if (expandedId) {
      setExpandedId(null);
      setTimeout(() => setExpandedId(expandedId), 50);
    }
  }

  const totalAmountValue = parseFloat(totalAmount) || 0;
  const firstRowNumber = totalCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRowNumber = Math.min(page * pageSize, totalCount);

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-green-100 rounded-lg flex items-center justify-center">
            <ClipboardList className="w-5 h-5 text-green-600" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Job Log</h1>
            <p className="text-sm text-slate-500">
              {totalCount} {totalCount === 1 ? 'entry' : 'entries'}
              {totalCount > 0 && ` · $${totalAmountValue.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} total`}
            </p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <form onSubmit={handleSearch} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="relative sm:col-span-2 lg:col-span-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search customer, location…"
              className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-green-500/50"
            />
          </div>
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value)}
            className="text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-green-500/50"
          >
            <option value="">All statuses</option>
            {validStatuses.map(s => <option key={s} value={s}>{formatStatus(s)}</option>)}
          </select>
          <input
            type="date"
            value={dateFrom}
            onChange={e => setDateFrom(e.target.value)}
            className="text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-green-500/50"
          />
          <input
            type="date"
            value={dateTo}
            onChange={e => setDateTo(e.target.value)}
            className="text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-green-500/50"
          />
        </div>
        <div className="flex gap-2 mt-3">
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 font-medium"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin inline" /> : 'Search'}
          </button>
          <button
            type="button"
            onClick={() => {
              setSearch(''); setStatusFilter(''); setDateFrom(''); setDateTo('');
              setLoading(true);
              setError('');
              fetchLogs({ search: '', status: '', dateFrom: '', dateTo: '' }, 1);
            }}
            className="px-4 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-50 font-medium text-slate-600"
          >
            Clear
          </button>
        </div>
      </form>

      {/* Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {error && (
          <div className="px-4 py-3 bg-red-50 border-b border-red-100 text-sm text-red-600">{error}</div>
        )}
        {loading ? (
          <div className="flex justify-center items-center py-20">
            <Loader2 className="w-7 h-7 animate-spin text-slate-400" />
          </div>
        ) : logs.length === 0 ? (
          <div className="text-center py-20 text-slate-400">
            <ClipboardList className="w-10 w-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No job logs found</p>
            <p className="text-sm mt-1">Try adjusting your filters</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {/* Header */}
            <div className="hidden md:grid grid-cols-[1.5fr_1.5fr_1fr_1fr_1fr_1fr_80px_40px] gap-3 px-4 py-2.5 bg-slate-50 border-b border-slate-200">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Customer</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Location / Area</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Date</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Employee</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Status</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Amount</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Invoice</span>
              <span />
            </div>

            {logs.map(log => (
              <div key={log.id}>
                <button
                  onClick={() => setExpandedId(expandedId === log.id ? null : log.id)}
                  className="w-full text-left hover:bg-slate-50 transition-colors"
                >
                  <div className="grid grid-cols-1 md:grid-cols-[1.5fr_1.5fr_1fr_1fr_1fr_1fr_80px_40px] gap-x-3 gap-y-1 px-4 py-3 items-center">
                    <div>
                      <p className="text-sm font-semibold text-slate-900">{log.customer_name}</p>
                      {log.client_name && log.client_name !== log.customer_name && (
                        <p className="text-xs text-slate-400">{log.client_name}</p>
                      )}
                    </div>
                    <div>
                      <p className="text-sm text-slate-700 flex items-center gap-1">
                        <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                        {log.site_location}
                      </p>
                      <p className="text-xs text-slate-400 ml-4">{log.serviced_area}</p>
                    </div>
                    <div className="flex items-center gap-1 text-sm text-slate-600">
                      <Calendar className="w-3 h-3 text-slate-400 md:hidden lg:block" />
                      {formatDate(log.job_date)}
                    </div>
                    <div className="flex items-center gap-1 text-sm text-slate-600">
                      <User className="w-3 h-3 text-slate-400 md:hidden lg:block" />
                      {log.employee_name || <span className="text-slate-400 italic">Unassigned</span>}
                    </div>
                    <div>
                      <span className={`inline-block text-xs px-2.5 py-1 rounded-full border font-medium ${statusColors[log.status] || 'bg-gray-100 text-gray-500 border-gray-200'}`}>
                        {formatStatus(log.status || 'completed')}
                      </span>
                    </div>
                    <div className="flex items-center gap-1 text-sm font-semibold text-slate-700">
                      <DollarSign className="w-3 h-3 text-slate-400" />
                      {log.amount ? parseFloat(log.amount).toLocaleString('en-US', { minimumFractionDigits: 2 }) : '—'}
                    </div>
                    <div>
                      {jobInvoiceMap[log.id] ? (
                        <a
                          href={`/admin/invoices/${jobInvoiceMap[log.id].id}/preview`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs text-blue-700 font-medium hover:text-blue-900"
                        >
                          <FileText className="w-3 h-3" />
                          {jobInvoiceMap[log.id].invoiceNumber}
                        </a>
                      ) : (
                        <span className="text-xs text-slate-300">—</span>
                      )}
                    </div>
                    <div className="flex justify-end">
                      {expandedId === log.id
                        ? <ChevronUp className="w-4 h-4 text-slate-400" />
                        : <ChevronDown className="w-4 h-4 text-slate-400" />
                      }
                    </div>
                  </div>
                </button>

                {expandedId === log.id && (
                  <RowDetail
                    log={log}
                    clients={clients}
                    onStatusChange={handleStatusChange}
                    onClientChange={handleClientChange}
                    onDelete={handleDelete}
                    onInvoiceGenerated={handleInvoiceGenerated}
                  />
                )}
              </div>
            ))}
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 bg-slate-50">
            <p className="text-xs text-slate-500">
              Showing {firstRowNumber}–{lastRowNumber} of {totalCount}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => {
                  setLoading(true);
                  setError('');
                  fetchLogs({ search, status: statusFilter, dateFrom, dateTo }, page - 1);
                }}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium text-slate-600"
              >
                Previous
              </button>
              <span className="text-xs text-slate-500">Page {page} of {totalPages}</span>
              <button
                type="button"
                disabled={page >= totalPages || loading}
                onClick={() => {
                  setLoading(true);
                  setError('');
                  fetchLogs({ search, status: statusFilter, dateFrom, dateTo }, page + 1);
                }}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-md bg-white hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed font-medium text-slate-600"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
