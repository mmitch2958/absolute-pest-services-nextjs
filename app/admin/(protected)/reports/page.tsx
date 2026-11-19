'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  BarChart3,
  Calendar,
  Download,
  DollarSign,
  FileText,
  Loader2,
  MapPin,
  Receipt,
  User,
} from 'lucide-react';

interface ReportRow {
  id: number;
  jobDate: string;
  customerName: string;
  clientName: string | null;
  employeeName: string | null;
  siteLocation: string;
  servicedArea: string;
  status: string;
  amount: string | null;
  invoicedTotal: string;
  paidTotal: string;
}

interface Employee { id: number; name: string; }
interface ClientOption { id: number; name: string; }

interface AppliedFilters {
  dateFrom: string;
  dateTo: string;
  status: string;
  employeeId: string;
  clientId: string;
}

const EMPTY_FILTERS: AppliedFilters = {
  dateFrom: '',
  dateTo: '',
  status: '',
  employeeId: '',
  clientId: '',
};

const statusColors: Record<string, string> = {
  scheduled: 'bg-blue-100 text-blue-700 border-blue-200',
  in_progress: 'bg-yellow-100 text-yellow-700 border-yellow-200',
  completed: 'bg-green-100 text-green-700 border-green-200',
  invoiced: 'bg-orange-100 text-orange-700 border-orange-200',
  paid: 'bg-purple-100 text-purple-700 border-purple-200',
  cancelled: 'bg-gray-100 text-gray-500 border-gray-200',
};

const validStatuses = ['scheduled', 'in_progress', 'completed', 'invoiced', 'paid', 'cancelled'];

/** Rows per request. The API caps this at 100; totals come from the server. */
const PAGE_SIZE = 50;

function formatStatus(s: string) {
  return s.split('_').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function formatDate(d: string) {
  if (!d) return '—';
  return new Date(`${d}T12:00:00`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatMoney(value: string | number | null) {
  const parsed = typeof value === 'number' ? value : parseFloat(String(value ?? ''));
  if (!Number.isFinite(parsed)) return '0.00';
  return parsed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function filtersToQuery(filters: AppliedFilters, extra?: Record<string, string>): string {
  const qs = new URLSearchParams();
  if (filters.dateFrom) qs.set('dateFrom', filters.dateFrom);
  if (filters.dateTo) qs.set('dateTo', filters.dateTo);
  if (filters.status) qs.set('status', filters.status);
  if (filters.employeeId) qs.set('employeeId', filters.employeeId);
  if (filters.clientId) qs.set('clientId', filters.clientId);
  for (const [key, value] of Object.entries(extra ?? {})) qs.set(key, value);
  return qs.toString();
}

/** First day of the current month, as `YYYY-MM-DD`, for the quick range. */
function monthStart(): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
}

function today(): string {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate()).toISOString().slice(0, 10);
}

export default function ReportsPage() {
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [clients, setClients] = useState<ClientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filters, setFilters] = useState<AppliedFilters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<AppliedFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [pageSize, setPageSize] = useState(PAGE_SIZE);
  const [summary, setSummary] = useState({ jobCount: 0, jobAmount: '0', invoicedTotal: '0', paidTotal: '0' });

  const fetchReports = useCallback(async (next: AppliedFilters, targetPage = 1) => {
    try {
      const qs = filtersToQuery(next, { page: String(targetPage), limit: String(PAGE_SIZE) });
      const res = await fetch(`/api/admin/reports?${qs}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || 'Failed to load reports.');
      setRows(data.rows || []);
      setEmployees(data.employees || []);
      setClients(data.clients || []);
      setSummary(data.summary || { jobCount: 0, jobAmount: '0', invoicedTotal: '0', paidTotal: '0' });
      setPageSize(data.pagination?.limit ?? PAGE_SIZE);
      setTotalPages(data.pagination?.totalPages ?? 0);
      setPage(data.pagination?.page ?? targetPage);
      setApplied(next);
    } catch (err) {
      setRows([]);
      setTotalPages(0);
      setSummary({ jobCount: 0, jobAmount: '0', invoicedTotal: '0', paidTotal: '0' });
      setError(err instanceof Error ? err.message : 'Failed to load reports.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => { void fetchReports(EMPTY_FILTERS, 1); });
  }, [fetchReports]);

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError('');
    fetchReports(filters, 1);
  }

  function handleClear() {
    setFilters(EMPTY_FILTERS);
    setLoading(true);
    setError('');
    fetchReports(EMPTY_FILTERS, 1);
  }

  function handleThisMonth() {
    const range = { ...filters, dateFrom: monthStart(), dateTo: today() };
    setFilters(range);
    setLoading(true);
    setError('');
    fetchReports(range, 1);
  }

  const exportHref = `/api/admin/reports?${filtersToQuery(applied, { format: 'csv' })}`;
  const pdfHref = `/api/admin/reports/export?${filtersToQuery(applied, { format: 'pdf' })}`;
  const firstRowNumber = summary.jobCount === 0 ? 0 : (page - 1) * pageSize + 1;
  const lastRowNumber = Math.min(page * pageSize, summary.jobCount);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 bg-green-100 rounded-lg flex items-center justify-center">
            <BarChart3 className="w-5 h-5 text-green-600" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">Reports</h1>
            <p className="text-sm text-slate-500">
              {summary.jobCount} {summary.jobCount === 1 ? 'job' : 'jobs'} · ${formatMoney(summary.jobAmount)} job value
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={pdfHref}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-white border border-slate-300 rounded-lg hover:bg-slate-50 font-medium text-slate-700"
          >
            <FileText className="w-4 h-4" />
            Download PDF
          </a>
          <a
            href={exportHref}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-white border border-slate-300 rounded-lg hover:bg-slate-50 font-medium text-slate-700"
          >
            <Download className="w-4 h-4" />
            Export CSV
          </a>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <label className="block">
            <span className="block text-xs font-medium text-slate-500 mb-1">From</span>
            <input
              type="date"
              value={filters.dateFrom}
              onChange={e => setFilters({ ...filters, dateFrom: e.target.value })}
              className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-green-500/50"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-500 mb-1">To</span>
            <input
              type="date"
              value={filters.dateTo}
              onChange={e => setFilters({ ...filters, dateTo: e.target.value })}
              className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-green-500/50"
            />
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-500 mb-1">Status</span>
            <select
              value={filters.status}
              onChange={e => setFilters({ ...filters, status: e.target.value })}
              className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-green-500/50"
            >
              <option value="">All statuses</option>
              {validStatuses.map(s => <option key={s} value={s}>{formatStatus(s)}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-500 mb-1">Employee</span>
            <select
              value={filters.employeeId}
              onChange={e => setFilters({ ...filters, employeeId: e.target.value })}
              className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-green-500/50"
            >
              <option value="">All employees</option>
              {employees.map(e => <option key={e.id} value={String(e.id)}>{e.name}</option>)}
            </select>
          </label>
          <label className="block">
            <span className="block text-xs font-medium text-slate-500 mb-1">Client</span>
            <select
              value={filters.clientId}
              onChange={e => setFilters({ ...filters, clientId: e.target.value })}
              className="w-full text-sm border border-slate-300 rounded-lg px-3 py-2 focus:outline-none focus:ring-2 focus:ring-green-500/50"
            >
              <option value="">All clients</option>
              {clients.map(c => <option key={c.id} value={String(c.id)}>{c.name}</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          <button
            type="submit"
            disabled={loading}
            className="px-4 py-2 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 font-medium"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin inline" /> : 'Run report'}
          </button>
          <button
            type="button"
            onClick={handleThisMonth}
            disabled={loading}
            className="px-4 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-50 font-medium text-slate-600 disabled:opacity-50"
          >
            This month
          </button>
          <button
            type="button"
            onClick={handleClear}
            disabled={loading}
            className="px-4 py-2 text-sm border border-slate-300 rounded-lg hover:bg-slate-50 font-medium text-slate-600 disabled:opacity-50"
          >
            Clear
          </button>
        </div>
      </form>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Jobs</p>
          <p className="text-lg font-bold text-slate-900 mt-1">{summary.jobCount}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Job value</p>
          <p className="text-lg font-bold text-slate-900 mt-1">${formatMoney(summary.jobAmount)}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Invoiced</p>
          <p className="text-lg font-bold text-slate-900 mt-1">${formatMoney(summary.invoicedTotal)}</p>
        </div>
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm">
          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Paid</p>
          <p className="text-lg font-bold text-slate-900 mt-1">${formatMoney(summary.paidTotal)}</p>
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        {error && (
          <div className="px-4 py-3 bg-red-50 border-b border-red-100 text-sm text-red-600">{error}</div>
        )}
        {loading ? (
          <div className="flex justify-center items-center py-20">
            <Loader2 className="w-7 h-7 animate-spin text-slate-400" />
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-20 text-slate-400">
            <BarChart3 className="w-10 h-10 mx-auto mb-3 opacity-40" />
            <p className="font-medium">No jobs match this report</p>
            <p className="text-sm mt-1">Try a wider date range or fewer filters</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            <div className="hidden md:grid grid-cols-[1fr_1.4fr_1.4fr_1fr_1fr_1fr_1fr] gap-3 px-4 py-2.5 bg-slate-50 border-b border-slate-200">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Date</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Customer</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Location / Area</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Employee</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Status</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Job amount</span>
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Invoiced</span>
            </div>

            {rows.map(row => (
              <div
                key={row.id}
                className="grid grid-cols-1 md:grid-cols-[1fr_1.4fr_1.4fr_1fr_1fr_1fr_1fr] gap-x-3 gap-y-1 px-4 py-3 items-center"
              >
                <div className="flex items-center gap-1 text-sm text-slate-600">
                  <Calendar className="w-3 h-3 text-slate-400 md:hidden" />
                  {formatDate(row.jobDate)}
                </div>
                <div>
                  <p className="text-sm font-semibold text-slate-900">{row.customerName}</p>
                  {row.clientName && row.clientName !== row.customerName && (
                    <p className="text-xs text-slate-400">{row.clientName}</p>
                  )}
                </div>
                <div>
                  <p className="text-sm text-slate-700 flex items-center gap-1">
                    <MapPin className="w-3 h-3 text-slate-400 shrink-0" />
                    {row.siteLocation}
                  </p>
                  <p className="text-xs text-slate-400 ml-4">{row.servicedArea}</p>
                </div>
                <div className="flex items-center gap-1 text-sm text-slate-600">
                  <User className="w-3 h-3 text-slate-400 md:hidden" />
                  {row.employeeName || <span className="text-slate-400 italic">Unassigned</span>}
                </div>
                <div>
                  <span className={`inline-block text-xs px-2.5 py-1 rounded-full border font-medium ${statusColors[row.status] || 'bg-gray-100 text-gray-500 border-gray-200'}`}>
                    {formatStatus(row.status || 'completed')}
                  </span>
                </div>
                <div className="flex items-center gap-1 text-sm font-semibold text-slate-700">
                  <DollarSign className="w-3 h-3 text-slate-400" />
                  {row.amount ? formatMoney(row.amount) : '—'}
                </div>
                <div className="flex items-center gap-1 text-sm text-slate-600">
                  <Receipt className="w-3 h-3 text-slate-400" />
                  {formatMoney(row.invoicedTotal)}
                </div>
              </div>
            ))}
          </div>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-200 bg-slate-50">
            <p className="text-xs text-slate-500">
              Showing {firstRowNumber}–{lastRowNumber} of {summary.jobCount}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={page <= 1 || loading}
                onClick={() => {
                  setLoading(true);
                  setError('');
                  fetchReports(applied, page - 1);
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
                  fetchReports(applied, page + 1);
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
