/**
 * Admin service reports: filter normalization, totals and CSV output (porting
 * plan P11).
 *
 * The legacy Express report built its own SQL by string concatenation and sent
 * the browser a `text/csv` blob that it assembled in the client. Two problems
 * came with that: a value containing a comma, quote or newline broke the file,
 * and the "totals" row was the sum of the visible page rather than of the
 * filtered set.
 *
 * These helpers are pure so the paging/filter rules, the money arithmetic and
 * the CSV escaping can be tested without a database or a Next.js runtime.
 */

import {
  DEFAULT_PAGE_SIZE,
  JOB_LOG_STATUSES,
  JobLogFilterError,
  MAX_PAGE_SIZE,
  isIsoDate,
} from './job-log-filters';

export interface ReportFilters {
  /** Inclusive lower bound as `YYYY-MM-DD`, or null. */
  dateFrom: string | null;
  /** Inclusive upper bound as `YYYY-MM-DD`, or null. */
  dateTo: string | null;
  status: string | null;
  employeeId: number | null;
  clientId: number | null;
  page: number;
  limit: number;
  offset: number;
}

export interface ReportQuery {
  dateFrom?: string | null;
  dateTo?: string | null;
  status?: string | null;
  employeeId?: string | number | null;
  clientId?: string | number | null;
  page?: string | number | null;
  limit?: string | number | null;
}

export interface ReportRow {
  id: number;
  jobDate: string;
  customerName: string;
  clientName: string | null;
  employeeName: string | null;
  siteLocation: string;
  servicedArea: string;
  status: string;
  /** Job-log amount as stored (decimal string), or null. */
  amount: string | null;
  /** Sum of non-void invoices raised from this job log. */
  invoicedTotal: string;
  /** Sum of paid invoices raised from this job log. */
  paidTotal: string;
}

export interface ReportTotals {
  jobCount: number;
  jobAmount: string;
  invoicedTotal: string;
  paidTotal: string;
}

function optionalText(value: string | number | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const trimmed = String(value).trim();
  return trimmed === '' ? null : trimmed;
}

function optionalDate(value: string | null | undefined, label: string): string | null {
  const text = optionalText(value);
  if (text === null) return null;
  if (!isIsoDate(text)) throw new JobLogFilterError(`Enter a valid ${label}.`);
  return text;
}

function optionalId(value: string | number | null | undefined, label: string): number | null {
  const text = optionalText(value);
  if (text === null) return null;
  const parsed = Number(text);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new JobLogFilterError(`Select a valid ${label}.`);
  }
  return parsed;
}

function positiveInt(value: string | number | null | undefined, fallback: number): number {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Normalize a report request. Dates are inclusive on both ends; an omitted
 * bound leaves that side of the range open.
 */
export function parseReportFilters(query: ReportQuery): ReportFilters {
  const dateFrom = optionalDate(query.dateFrom, 'start date');
  const dateTo = optionalDate(query.dateTo, 'end date');
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new JobLogFilterError('The start date must be on or before the end date.');
  }

  const statusText = optionalText(query.status)?.toLowerCase() ?? null;
  if (statusText !== null && !(JOB_LOG_STATUSES as readonly string[]).includes(statusText)) {
    throw new JobLogFilterError('Select a valid job status.');
  }

  const page = positiveInt(query.page, 1);
  const limit = Math.min(MAX_PAGE_SIZE, positiveInt(query.limit, DEFAULT_PAGE_SIZE));

  return {
    dateFrom,
    dateTo,
    status: statusText,
    employeeId: optionalId(query.employeeId, 'employee'),
    clientId: optionalId(query.clientId, 'client'),
    page,
    limit,
    offset: (page - 1) * limit,
  };
}

/** Money in cents, so summing thousands of rows cannot drift through floats. */
export function moneyToCents(value: string | number | null | undefined): number {
  if (value === null || value === undefined || value === '') return 0;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.round(parsed * 100);
}

/** Cents back to a plain `1234.56` string; no symbols or thousands separators. */
export function centsToMoney(cents: number): string {
  const rounded = Math.round(cents);
  const sign = rounded < 0 ? '-' : '';
  const absolute = Math.abs(rounded);
  return `${sign}${Math.floor(absolute / 100)}.${String(absolute % 100).padStart(2, '0')}`;
}

/**
 * Totals for the whole filtered set. The route feeds this the same rows the
 * job-log list query would return, which is what makes the report and the
 * job-log list reconcile instead of disagreeing by a page.
 */
export function summarizeReportRows(rows: readonly ReportRow[]): ReportTotals {
  let jobCents = 0;
  let invoicedCents = 0;
  let paidCents = 0;
  for (const row of rows) {
    jobCents += moneyToCents(row.amount);
    invoicedCents += moneyToCents(row.invoicedTotal);
    paidCents += moneyToCents(row.paidTotal);
  }
  return {
    jobCount: rows.length,
    jobAmount: centsToMoney(jobCents),
    invoicedTotal: centsToMoney(invoicedCents),
    paidTotal: centsToMoney(paidCents),
  };
}

/**
 * Inclusive date-range rule in TypeScript. The report SQL applies
 * `DATE(job_date) >= dateFrom` and `DATE(job_date) <= dateTo`, so both ends
 * belong to the range; this mirror lets the boundaries be pinned in a test
 * without a database.
 */
export function reportDateInRange(
  jobDate: string | Date | null | undefined,
  dateFrom: string | null,
  dateTo: string | null,
): boolean {
  const date = isoDateOf(jobDate);
  if (!date) return false;
  if (dateFrom !== null && date < dateFrom) return false;
  if (dateTo !== null && date > dateTo) return false;
  return true;
}

/** ISO date part of a timestamp or date value, in `YYYY-MM-DD`. */
export function isoDateOf(value: string | Date | null | undefined): string {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : text;
}

/**
 * Shape one SQL row (snake_case columns) into a report row.
 *
 * Kept here rather than in the route so the CSV/test layer sees exactly the
 * fields the page receives.
 */
export function normalizeReportRow(raw: Record<string, unknown>): ReportRow {
  const text = (value: unknown): string | null =>
    value === null || value === undefined ? null : String(value);
  return {
    id: Number(raw.id ?? 0),
    jobDate: isoDateOf(text(raw.job_date)),
    customerName: text(raw.customer_name) ?? '',
    clientName: text(raw.client_name),
    employeeName: text(raw.employee_name),
    siteLocation: text(raw.site_location) ?? '',
    servicedArea: text(raw.serviced_area) ?? '',
    status: text(raw.status) ?? '',
    amount: text(raw.amount),
    invoicedTotal: text(raw.invoiced_total) ?? '0',
    paidTotal: text(raw.paid_total) ?? '0',
  };
}

export const REPORT_CSV_HEADERS = [
  'Job date',
  'Customer',
  'Client',
  'Location',
  'Area',
  'Employee',
  'Status',
  'Job amount',
  'Invoiced',
  'Paid',
] as const;

/** One CSV row in the same column order as {@link REPORT_CSV_HEADERS}. */
export function reportRowCsvValues(row: ReportRow): Array<string | null> {
  return [
    row.jobDate,
    row.customerName,
    row.clientName,
    row.siteLocation,
    row.servicedArea,
    row.employeeName,
    row.status,
    row.amount === null ? null : centsToMoney(moneyToCents(row.amount)),
    centsToMoney(moneyToCents(row.invoicedTotal)),
    centsToMoney(moneyToCents(row.paidTotal)),
  ];
}

/**
 * RFC 4180 field escaping: quote a field that contains a comma, quote or line
 * break, and double any embedded quote.
 */
export function csvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  let text = String(value);
  // Spreadsheet formula guard: Excel and Google Sheets execute a cell whose
  // text starts with `=`, `+`, `-`, `@`, a tab or a carriage return. A job note
  // or client name is free text, so prefix an apostrophe and keep it text.
  // A real number (including a negative amount) is left alone so money columns
  // stay numeric in the spreadsheet.
  const numeric = /^-?\d+(\.\d+)?$/.test(text);
  if (!numeric && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** CSV document with a header row and CRLF line endings. */
export function toCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null | undefined>>,
): string {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) lines.push(row.map(csvCell).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Download filename that states the range it covers, e.g.
 * `absolute-pest-report-2026-01-01-to-2026-03-31.csv`.
 */
export function reportCsvFileName(dateFrom: string | null, dateTo: string | null): string {
  if (dateFrom && dateTo) return `absolute-pest-report-${dateFrom}-to-${dateTo}.csv`;
  if (dateFrom) return `absolute-pest-report-from-${dateFrom}.csv`;
  if (dateTo) return `absolute-pest-report-through-${dateTo}.csv`;
  return 'absolute-pest-report-all-dates.csv';
}
