/**
 * Admin job-log list query normalization.
 *
 * The list endpoint used to choose ONE filter branch with an if/else chain, so
 * combining a search term with a status or a date range silently dropped every
 * filter except the first match, and every branch stopped at `LIMIT 200` with
 * no count and no way to reach older rows. The page then printed the number of
 * loaded rows and the sum of their amounts as if they were totals for the whole
 * dataset.
 *
 * These helpers normalize the query string once, before the SQL is built, so
 * all filters can be applied together, paging is clamped, and a malformed date
 * answers 400 instead of reaching `::date` and returning a 500.
 */

/** Statuses offered by the admin list filter. Mirrors the job_logs status values. */
export const JOB_LOG_STATUSES = [
  'scheduled',
  'in_progress',
  'completed',
  'invoiced',
  'paid',
  'cancelled',
] as const;

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
/** Search terms longer than this are truncated before they become an ILIKE pattern. */
export const MAX_SEARCH_LENGTH = 200;

export class JobLogFilterError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JobLogFilterError';
  }
}

export interface JobLogListFilters {
  /** Trimmed search term, or null when the caller did not search. */
  search: string | null;
  /** Ready-to-use `%term%` ILIKE pattern, or null. */
  searchPattern: string | null;
  /** Lower-cased status, or null. */
  status: string | null;
  /** Inclusive lower bound as `YYYY-MM-DD`, or null. */
  dateFrom: string | null;
  /** Inclusive upper bound as `YYYY-MM-DD`, or null. */
  dateTo: string | null;
  page: number;
  limit: number;
  offset: number;
}

export interface JobLogListQuery {
  search?: string | null;
  status?: string | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  page?: string | number | null;
  limit?: string | number | null;
}

/** True for a real calendar date written as `YYYY-MM-DD`. */
export function isIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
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

function positiveInt(value: string | number | null | undefined, fallback: number): number {
  if (value === undefined || value === null || String(value).trim() === '') return fallback;
  const parsed = parseInt(String(value), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Normalize a list request.
 *
 * Throws {@link JobLogFilterError} with a message that is safe to show in the
 * admin UI. Unknown statuses and malformed or reversed dates are rejected
 * rather than silently producing an empty table.
 */
export function parseJobLogListFilters(query: JobLogListQuery): JobLogListFilters {
  const search = optionalText(query.search);
  const statusText = optionalText(query.status)?.toLowerCase() ?? null;

  if (statusText !== null && !(JOB_LOG_STATUSES as readonly string[]).includes(statusText)) {
    throw new JobLogFilterError('Select a valid job status.');
  }

  const dateFrom = optionalDate(query.dateFrom, 'start date');
  const dateTo = optionalDate(query.dateTo, 'end date');
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new JobLogFilterError('The start date must be on or before the end date.');
  }

  const page = positiveInt(query.page, 1);
  const limit = Math.min(MAX_PAGE_SIZE, positiveInt(query.limit, DEFAULT_PAGE_SIZE));
  const boundedSearch = search === null ? null : search.slice(0, MAX_SEARCH_LENGTH);

  return {
    search: boundedSearch,
    searchPattern: boundedSearch === null ? null : `%${boundedSearch}%`,
    status: statusText,
    dateFrom,
    dateTo,
    page,
    limit,
    offset: (page - 1) * limit,
  };
}

/** True when an unknown error is a filter failure safe to show to the caller. */
export function isJobLogFilterError(error: unknown): error is JobLogFilterError {
  return error instanceof JobLogFilterError;
}
