'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ReminderSettings, ReviewSettings } from '@/lib/reminder-rules';
import {
  AlertCircle,
  Bell,
  CheckCircle2,
  Loader2,
  Mail,
  MessageSquare,
  RefreshCw,
  Save,
  Send,
  Star,
} from 'lucide-react';

interface DeliveryStatus {
  email: boolean;
  sms: boolean;
}

interface SettingsResponse {
  reminders: ReminderSettings;
  reviews: ReviewSettings;
  delivery: DeliveryStatus;
}

type LogKind = 'reminder' | 'review';

interface ReminderLogRow {
  id: number;
  appointment_type: string;
  appointment_id: number;
  reminder_type: string;
  channel: string;
  recipient_email: string | null;
  recipient_phone: string | null;
  sent_at: string;
  success: boolean;
  error_message: string | null;
  customer_name: string | null;
}

interface ReviewLogRow {
  id: number;
  client_id: number | null;
  job_log_id: number | null;
  recipient_email: string;
  trigger_type: string;
  status: string;
  scheduled_send_at: string;
  sent_at: string | null;
  attempt_count: number;
  error_message: string | null;
  client_name: string | null;
}

interface LogsResponse {
  kind: LogKind;
  logs: Array<ReminderLogRow | ReviewLogRow>;
  total: number;
  page: number;
  pageSize: number;
  pages: number;
}

interface SendResult {
  channel: string;
  success: boolean;
  error: string | null;
}

interface SendOutcome {
  inspectionId: number;
  customerName: string;
  appointmentAt: string;
  reminderType: string;
  sent: SendResult[];
  suppressed: Array<{ channel: string; code: string; reason: string }>;
  skipped: string | null;
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

function hourLabel(hour: number): string {
  const suffix = hour < 12 ? 'AM' : 'PM';
  const display = hour % 12 === 0 ? 12 : hour % 12;
  return `${display}:00 ${suffix} (${String(hour).padStart(2, '0')}:00)`;
}

function formatMoment(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'America/New_York',
  });
}

const inputClass =
  'w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-green-500 focus:outline-none focus:ring-2 focus:ring-green-100';
const labelClass = 'block text-sm font-medium text-slate-700 mb-1';
const cardClass = 'bg-white rounded-xl border border-slate-200 shadow-sm p-5';

function Toggle({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
}) {
  return (
    <label className="flex items-start gap-3 py-2 cursor-pointer">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 h-4 w-4 rounded border-slate-300 text-green-600 focus:ring-green-500"
      />
      <span>
        <span className="block text-sm font-medium text-slate-800">{label}</span>
        {hint ? <span className="block text-xs text-slate-500">{hint}</span> : null}
      </span>
    </label>
  );
}

export default function ReminderSettingsPage() {
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [kind, setKind] = useState<LogKind>('reminder');
  const [status, setStatus] = useState('all');
  const [channel, setChannel] = useState('all');
  const [reminderType, setReminderType] = useState('all');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);
  const [logs, setLogs] = useState<LogsResponse | null>(null);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logsError, setLogsError] = useState('');

  const [inspectionId, setInspectionId] = useState('');
  const [sendType, setSendType] = useState('');
  const [sendChannel, setSendChannel] = useState('both');
  const [force, setForce] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');
  const [sendOutcome, setSendOutcome] = useState<SendOutcome | null>(null);

  const loadSettings = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/settings/reminders', { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) {
        setError(data?.error || 'Could not load reminder settings.');
        return;
      }
      setSettings(data as SettingsResponse);
    } catch {
      setError('Could not load reminder settings.');
    } finally {
      setLoading(false);
    }
  }, []);

  const loadLogs = useCallback(async () => {
    const params = new URLSearchParams({ kind, page: String(page), pageSize: '25' });
    if (status !== 'all') params.set('status', status);
    if (search.trim()) params.set('search', search.trim());
    if (dateFrom) params.set('from', dateFrom);
    if (dateTo) params.set('to', dateTo);
    if (kind === 'reminder') {
      if (channel !== 'all') params.set('channel', channel);
      if (reminderType !== 'all') params.set('type', reminderType);
    }
    try {
      const response = await fetch(`/api/admin/reminders/logs?${params.toString()}`, {
        cache: 'no-store',
      });
      const data = await response.json();
      if (!response.ok) {
        setLogsError(data?.error || 'Could not load delivery logs.');
        return;
      }
      setLogs(data as LogsResponse);
    } catch {
      setLogsError('Could not load delivery logs.');
    } finally {
      setLogsLoading(false);
    }
  }, [kind, page, status, search, dateFrom, dateTo, channel, reminderType]);

  useEffect(() => {
    queueMicrotask(() => { void loadSettings(); });
  }, [loadSettings]);

  useEffect(() => {
    queueMicrotask(() => { void loadLogs(); });
  }, [loadLogs]);

  function beginLogsRefresh() {
    setLogsLoading(true);
    setLogsError('');
  }

  const hourOptions = useMemo(() => HOURS.map((hour) => ({ value: hour, label: hourLabel(hour) })), []);

  function patchReminders(patch: Partial<ReminderSettings>) {
    setSettings((current) =>
      current ? { ...current, reminders: { ...current.reminders, ...patch } } : current,
    );
    setNotice('');
  }

  function patchReviews(patch: Partial<ReviewSettings>) {
    setSettings((current) =>
      current ? { ...current, reviews: { ...current.reviews, ...patch } } : current,
    );
    setNotice('');
  }

  async function save() {
    if (!settings) return;
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/admin/settings/reminders', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reminders: settings.reminders, reviews: settings.reviews }),
      });
      const data = await response.json();
      if (!response.ok) {
        const details: string[] = Array.isArray(data?.errors) ? data.errors : [];
        setError(details.length ? details.join(' ') : data?.error || 'Could not save settings.');
        return;
      }
      setSettings((current) =>
        current
          ? { ...current, reminders: data.reminders, reviews: data.reviews }
          : current,
      );
      setNotice('Settings saved. The reminder and review jobs pick these up on their next run.');
    } catch {
      setError('Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

  async function sendNow() {
    setSending(true);
    setSendError('');
    setSendOutcome(null);
    try {
      const response = await fetch('/api/admin/reminders/send-now', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          inspectionId: Number(inspectionId),
          reminderType: sendType || undefined,
          channel: sendChannel,
          force,
        }),
      });
      const data = await response.json();
      if (data?.outcome) setSendOutcome(data.outcome as SendOutcome);
      if (!response.ok || !data?.ok) {
        setSendError(data?.error || 'The reminder was not sent.');
        return;
      }
      beginLogsRefresh();
      loadLogs();
    } catch {
      setSendError('Could not send the reminder.');
    } finally {
      setSending(false);
    }
  }

  if (loading && !settings) {
    return (
      <div className="min-h-screen bg-slate-50 p-6">
        <div className="flex items-center gap-2 text-slate-600">
          <Loader2 className="h-5 w-5 animate-spin" /> Loading reminder settings…
        </div>
      </div>
    );
  }

  const reminders = settings?.reminders;
  const reviews = settings?.reviews;

  return (
    <div className="min-h-screen bg-slate-50 p-4 sm:p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-bold text-slate-900">Reminders &amp; Reviews</h1>
            <p className="mt-1 text-sm text-slate-600">
              Appointment reminders, review requests, delivery history and manual sends.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                settings?.delivery.email
                  ? 'bg-green-50 text-green-700'
                  : 'bg-amber-50 text-amber-700'
              }`}
            >
              <Mail className="h-3.5 w-3.5" />
              {settings?.delivery.email ? 'Email configured' : 'Email not configured'}
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium ${
                settings?.delivery.sms ? 'bg-green-50 text-green-700' : 'bg-amber-50 text-amber-700'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" />
              {settings?.delivery.sms ? 'Text configured' : 'Text not configured'}
            </span>
            <button
              type="button"
              onClick={save}
              disabled={saving || !settings}
              className="inline-flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60"
            >
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save settings
            </button>
          </div>
        </div>

        {error ? (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {error}
          </div>
        ) : null}
        {notice ? (
          <div className="flex items-start gap-2 rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-700">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" /> {notice}
          </div>
        ) : null}

        {reminders && reviews ? (
          <div className="grid gap-5 lg:grid-cols-2">
            <section className={cardClass}>
              <div className="mb-3 flex items-center gap-2">
                <Bell className="h-5 w-5 text-green-600" />
                <h2 className="text-lg font-semibold text-slate-900">Appointment reminders</h2>
              </div>

              <Toggle
                checked={reminders.reminders_enabled}
                onChange={(value) => patchReminders({ reminders_enabled: value })}
                label="Send appointment reminders"
                hint="Turns every scheduled reminder off when unchecked."
              />
              <Toggle
                checked={reminders.reminder_24h_enabled}
                onChange={(value) => patchReminders({ reminder_24h_enabled: value })}
                label="Day-before reminder"
                hint="Runs once a day at the hour below."
              />
              <Toggle
                checked={reminders.reminder_same_day_enabled}
                onChange={(value) => patchReminders({ reminder_same_day_enabled: value })}
                label="Morning-of reminder"
                hint="Runs once a day at 7:00 AM Eastern."
              />
              <Toggle
                checked={reminders.reminder_email_enabled}
                onChange={(value) => patchReminders({ reminder_email_enabled: value })}
                label="Email reminders"
              />
              <Toggle
                checked={reminders.reminder_sms_enabled}
                onChange={(value) => patchReminders({ reminder_sms_enabled: value })}
                label="Text reminders"
              />

              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelClass} htmlFor="reminder-hour">
                    Day-before send hour
                  </label>
                  <select
                    id="reminder-hour"
                    className={inputClass}
                    value={reminders.reminder_time_hour}
                    onChange={(event) =>
                      patchReminders({ reminder_time_hour: Number(event.target.value) })
                    }
                  >
                    {hourOptions.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelClass} htmlFor="reminder-timezone">
                    Time zone
                  </label>
                  <input
                    id="reminder-timezone"
                    className={inputClass}
                    value={reminders.reminder_timezone}
                    onChange={(event) => patchReminders({ reminder_timezone: event.target.value })}
                  />
                </div>
              </div>

              <div className="mt-3 border-t border-slate-100 pt-2">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Reminder sources
                </p>
                <Toggle
                  checked={reminders.reminder_inspection_enabled}
                  onChange={(value) => patchReminders({ reminder_inspection_enabled: value })}
                  label="Inspections"
                />
                <Toggle
                  checked={reminders.reminder_service_request_enabled}
                  onChange={(value) => patchReminders({ reminder_service_request_enabled: value })}
                  label="Service requests"
                  hint="Saved now; dispatch lands in a later slice."
                />
                <Toggle
                  checked={reminders.reminder_job_log_enabled}
                  onChange={(value) => patchReminders({ reminder_job_log_enabled: value })}
                  label="Scheduled jobs"
                  hint="Saved now; dispatch lands in a later slice."
                />
              </div>
            </section>

            <section className={cardClass}>
              <div className="mb-3 flex items-center gap-2">
                <Star className="h-5 w-5 text-amber-500" />
                <h2 className="text-lg font-semibold text-slate-900">Review requests</h2>
              </div>

              <Toggle
                checked={reviews.enabled}
                onChange={(value) => patchReviews({ enabled: value })}
                label="Ask for a review after a completed job"
                hint="Hourly check; delay, cooldown and yearly cap still apply."
              />

              <div className="mt-2 grid gap-3 sm:grid-cols-3">
                <div>
                  <label className={labelClass} htmlFor="review-delay">
                    Delay (hours)
                  </label>
                  <input
                    id="review-delay"
                    type="number"
                    min={0}
                    max={720}
                    className={inputClass}
                    value={reviews.delayHours}
                    onChange={(event) => patchReviews({ delayHours: Number(event.target.value) })}
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="review-cooldown">
                    Cooldown (days)
                  </label>
                  <input
                    id="review-cooldown"
                    type="number"
                    min={0}
                    max={3650}
                    className={inputClass}
                    value={reviews.cooldownDays}
                    onChange={(event) => patchReviews({ cooldownDays: Number(event.target.value) })}
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="review-cap">
                    Max per year
                  </label>
                  <input
                    id="review-cap"
                    type="number"
                    min={0}
                    max={100}
                    className={inputClass}
                    value={reviews.maxPerYear}
                    onChange={(event) => patchReviews({ maxPerYear: Number(event.target.value) })}
                  />
                </div>
              </div>

              <div className="mt-3">
                <label className={labelClass} htmlFor="review-google">
                  Google review link
                </label>
                <input
                  id="review-google"
                  className={inputClass}
                  value={reviews.googleReviewLink}
                  onChange={(event) => patchReviews({ googleReviewLink: event.target.value })}
                />
              </div>
              <div className="mt-3">
                <label className={labelClass} htmlFor="review-facebook">
                  Facebook review link (optional)
                </label>
                <input
                  id="review-facebook"
                  className={inputClass}
                  value={reviews.facebookReviewLink ?? ''}
                  onChange={(event) =>
                    patchReviews({ facebookReviewLink: event.target.value || null })
                  }
                />
              </div>
              <div className="mt-3">
                <label className={labelClass} htmlFor="review-message">
                  Custom message (optional, 500 characters)
                </label>
                <textarea
                  id="review-message"
                  rows={2}
                  className={inputClass}
                  value={reviews.customMessage ?? ''}
                  onChange={(event) => patchReviews({ customMessage: event.target.value || null })}
                />
              </div>
            </section>
          </div>
        ) : null}

        <section className={cardClass}>
          <div className="mb-3 flex items-center gap-2">
            <Send className="h-5 w-5 text-slate-600" />
            <h2 className="text-lg font-semibold text-slate-900">Send a reminder now</h2>
          </div>
          <p className="mb-3 text-sm text-slate-600">
            Sends for one inspection outside the scheduled window. Settings, opt-outs and duplicate
            checks still apply.
          </p>
          <div className="grid gap-3 sm:grid-cols-4">
            <div>
              <label className={labelClass} htmlFor="send-inspection">
                Inspection id
              </label>
              <input
                id="send-inspection"
                inputMode="numeric"
                className={inputClass}
                value={inspectionId}
                onChange={(event) => setInspectionId(event.target.value.replace(/[^0-9]/g, ''))}
                placeholder="e.g. 148"
              />
            </div>
            <div>
              <label className={labelClass} htmlFor="send-type">
                Message
              </label>
              <select
                id="send-type"
                className={inputClass}
                value={sendType}
                onChange={(event) => setSendType(event.target.value)}
              >
                <option value="">Automatic</option>
                <option value="24h">Day-before wording</option>
                <option value="same_day">Morning-of wording</option>
              </select>
            </div>
            <div>
              <label className={labelClass} htmlFor="send-channel">
                Channel
              </label>
              <select
                id="send-channel"
                className={inputClass}
                value={sendChannel}
                onChange={(event) => setSendChannel(event.target.value)}
              >
                <option value="both">Email and text</option>
                <option value="email">Email only</option>
                <option value="sms">Text only</option>
              </select>
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={sendNow}
                disabled={sending || !inspectionId}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Send now
              </button>
            </div>
          </div>
          <label className="mt-2 flex items-center gap-2 text-sm text-slate-600">
            <input
              type="checkbox"
              checked={force}
              onChange={(event) => setForce(event.target.checked)}
              className="h-4 w-4 rounded border-slate-300 text-green-600 focus:ring-green-500"
            />
            Send again even if a reminder already went out (opt-outs still respected)
          </label>

          {sendError ? (
            <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {sendError}
            </div>
          ) : null}

          {sendOutcome ? (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm">
              <p className="font-medium text-slate-800">
                {sendOutcome.customerName} · {formatMoment(sendOutcome.appointmentAt)} ·{' '}
                {sendOutcome.reminderType === '24h' ? 'day-before' : 'morning-of'} wording
              </p>
              <ul className="mt-2 space-y-1">
                {sendOutcome.sent.map((result) => (
                  <li
                    key={result.channel}
                    className={result.success ? 'text-green-700' : 'text-red-700'}
                  >
                    {result.channel === 'email' ? 'Email' : 'Text'}:{' '}
                    {result.success ? 'sent' : result.error ?? 'failed'}
                  </li>
                ))}
                {sendOutcome.suppressed.map((item) => (
                  <li key={`${item.channel}-${item.code}`} className="text-slate-600">
                    {item.channel === 'email' ? 'Email' : 'Text'} skipped: {item.reason}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        <section className={cardClass}>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold text-slate-900">Delivery log</h2>
            <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
              {(['reminder', 'review'] as LogKind[]).map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => {
                    if (kind !== value) beginLogsRefresh();
                    setKind(value);
                    setStatus('all');
                    setPage(1);
                  }}
                  className={`rounded-md px-3 py-1 text-sm font-medium ${
                    kind === value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {value === 'reminder' ? 'Reminders' : 'Review requests'}
                </button>
              ))}
            </div>
          </div>

          <div className="mb-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            <select
              className={inputClass}
              value={status}
              onChange={(event) => {
                beginLogsRefresh();
                setStatus(event.target.value);
                setPage(1);
              }}
              aria-label="Status"
            >
              <option value="all">All statuses</option>
              {kind === 'review' ? (
                <>
                  <option value="pending">Pending</option>
                  <option value="sent">Sent</option>
                  <option value="failed">Failed</option>
                  <option value="skipped">Skipped</option>
                  <option value="cancelled">Cancelled</option>
                </>
              ) : (
                <>
                  <option value="sent">Sent</option>
                  <option value="failed">Failed</option>
                </>
              )}
            </select>
            {kind === 'reminder' ? (
              <>
                <select
                  className={inputClass}
                  value={channel}
                  onChange={(event) => {
                    beginLogsRefresh();
                    setChannel(event.target.value);
                    setPage(1);
                  }}
                  aria-label="Channel"
                >
                  <option value="all">All channels</option>
                  <option value="email">Email</option>
                  <option value="sms">Text</option>
                </select>
                <select
                  className={inputClass}
                  value={reminderType}
                  onChange={(event) => {
                    beginLogsRefresh();
                    setReminderType(event.target.value);
                    setPage(1);
                  }}
                  aria-label="Reminder type"
                >
                  <option value="all">All reminder types</option>
                  <option value="24h">Day before</option>
                  <option value="same_day">Morning of</option>
                </select>
              </>
            ) : null}
            <input
              className={inputClass}
              placeholder="Name, email or phone"
              value={search}
              onChange={(event) => {
                beginLogsRefresh();
                setSearch(event.target.value);
                setPage(1);
              }}
              aria-label="Search"
            />
            <div className="flex items-center gap-2">
              <input
                type="date"
                className={inputClass}
                value={dateFrom}
                onChange={(event) => {
                  beginLogsRefresh();
                  setDateFrom(event.target.value);
                  setPage(1);
                }}
                aria-label="From date"
              />
              <input
                type="date"
                className={inputClass}
                value={dateTo}
                onChange={(event) => {
                  beginLogsRefresh();
                  setDateTo(event.target.value);
                  setPage(1);
                }}
                aria-label="To date"
              />
            </div>
          </div>

          {logsError ? (
            <div className="mb-2 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" /> {logsError}
            </div>
          ) : null}

          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-3 py-2">When</th>
                  {kind === 'reminder' ? (
                    <>
                      <th className="px-3 py-2">Customer</th>
                      <th className="px-3 py-2">Appointment</th>
                      <th className="px-3 py-2">Type</th>
                      <th className="px-3 py-2">Channel</th>
                      <th className="px-3 py-2">Result</th>
                    </>
                  ) : (
                    <>
                      <th className="px-3 py-2">Client</th>
                      <th className="px-3 py-2">Recipient</th>
                      <th className="px-3 py-2">Trigger</th>
                      <th className="px-3 py-2">Status</th>
                      <th className="px-3 py-2">Tries</th>
                    </>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {logsLoading ? (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                      <Loader2 className="mx-auto h-5 w-5 animate-spin" />
                    </td>
                  </tr>
                ) : logs && logs.logs.length > 0 ? (
                  logs.logs.map((row) =>
                    kind === 'reminder'
                      ? renderReminderRow(row as ReminderLogRow)
                      : renderReviewRow(row as ReviewLogRow),
                  )
                ) : (
                  <tr>
                    <td colSpan={6} className="px-3 py-6 text-center text-slate-500">
                      No log entries for these filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm text-slate-600">
            <span>
              {logs ? `${logs.total} entr${logs.total === 1 ? 'y' : 'ies'}` : '—'}
              {logs && logs.total > 0 ? ` · page ${logs.page} of ${logs.pages}` : ''}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  beginLogsRefresh();
                  setPage((current) => Math.max(1, current - 1));
                }}
                disabled={!logs || logs.page <= 1 || logsLoading}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Previous
              </button>
              <button
                type="button"
                onClick={() => {
                  beginLogsRefresh();
                  setPage((current) => current + 1);
                }}
                disabled={!logs || logs.page >= logs.pages || logsLoading}
                className="rounded-lg border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Next
              </button>
              <button
                type="button"
                onClick={loadLogs}
                disabled={logsLoading}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${logsLoading ? 'animate-spin' : ''}`} /> Refresh
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}

function renderReminderRow(row: ReminderLogRow) {
  return (
    <tr key={`reminder-${row.id}`} className="hover:bg-slate-50">
      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{formatMoment(row.sent_at)}</td>
      <td className="px-3 py-2 text-slate-800">
        {row.customer_name ?? '—'}
        <span className="block text-xs text-slate-500">
          {row.recipient_email ?? row.recipient_phone ?? ''}
        </span>
      </td>
      <td className="px-3 py-2 text-slate-600">
        #{row.appointment_id}
        <span className="block text-xs text-slate-500">{row.appointment_type}</span>
      </td>
      <td className="px-3 py-2 text-slate-600">
        {row.reminder_type === '24h' ? 'Day before' : 'Morning of'}
      </td>
      <td className="px-3 py-2 text-slate-600">{row.channel === 'email' ? 'Email' : 'Text'}</td>
      <td className="px-3 py-2">
        {row.success ? (
          <span className="text-green-700">Sent</span>
        ) : (
          <span className="text-red-700" title={row.error_message ?? undefined}>
            Failed
            <span className="block max-w-[16rem] truncate text-xs text-red-500">
              {row.error_message ?? ''}
            </span>
          </span>
        )}
      </td>
    </tr>
  );
}

function renderReviewRow(row: ReviewLogRow) {
  return (
    <tr key={`review-${row.id}`} className="hover:bg-slate-50">
      <td className="whitespace-nowrap px-3 py-2 text-slate-600">
        {formatMoment(row.sent_at ?? row.scheduled_send_at)}
      </td>
      <td className="px-3 py-2 text-slate-800">{row.client_name ?? '—'}</td>
      <td className="px-3 py-2 text-slate-600">
        {row.recipient_email}
        {row.job_log_id ? (
          <span className="block text-xs text-slate-500">Job #{row.job_log_id}</span>
        ) : null}
      </td>
      <td className="px-3 py-2 text-slate-600">{row.trigger_type.replace(/_/g, ' ')}</td>
      <td className="px-3 py-2">
        <span
          className={
            row.status === 'sent'
              ? 'text-green-700'
              : row.status === 'failed'
                ? 'text-red-700'
                : 'text-slate-600'
          }
        >
          {row.status}
        </span>
        {row.error_message ? (
          <span className="block max-w-[16rem] truncate text-xs text-red-500">
            {row.error_message}
          </span>
        ) : null}
      </td>
      <td className="px-3 py-2 text-slate-600">{row.attempt_count}</td>
    </tr>
  );
}
