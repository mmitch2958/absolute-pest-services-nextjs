/**
 * Offline job-history rules (STE-540 P10).
 *
 * The history screen keeps a copy of the last accepted list on the device, so
 * a technician in a dead zone still sees recent visits and their photos. The
 * copy is dated; the screen says how old it is instead of pretending it is
 * live.
 *
 * Pure: no storage, no network, no clock reads unless `nowMs` is passed.
 */

/** After this long the copy is shown with an extra warning. */
export const HISTORY_STALE_AFTER_MS = 24 * 60 * 60 * 1000;

export interface HistoryFallbackInput {
  online: boolean;
  requestFailed: boolean;
  hasCache: boolean;
}

/**
 * Use the saved copy only when the device is offline or the request failed.
 * A successful response always wins, even a shorter one.
 */
export function shouldUseCachedHistory(input: HistoryFallbackInput): boolean {
  return input.hasCache && (!input.online || input.requestFailed);
}

export interface CachedPlan {
  useCache: boolean;
  showBanner: boolean;
}

export function planHistoryLoad(input: HistoryFallbackInput): CachedPlan {
  const useCache = shouldUseCachedHistory(input);
  return { useCache, showBanner: useCache };
}

function parseTime(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim() === '') return null;
  const millis = Date.parse(value);
  return Number.isFinite(millis) ? millis : null;
}

export function isHistoryStale(cachedAt: string | null | undefined, nowMs: number): boolean {
  const millis = parseTime(cachedAt);
  if (millis === null) return true;
  return Math.abs(nowMs - millis) > HISTORY_STALE_AFTER_MS;
}

/** "Saved copy from Nov 16, 7:42 AM" — no time zone jargon on the field screen. */
export function cachedHistoryLabel(cachedAt: string | null | undefined): string {
  const millis = parseTime(cachedAt);
  if (millis === null) return 'Saved copy';
  const formatted = new Date(millis).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  return `Saved copy from ${formatted}`;
}

/**
 * Keep only the fields the history screen renders. The copy is small, and a
 * photo list is included so the thumbnails still work offline.
 */
export function normalizeHistoryLog(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const id = typeof row.id === 'number' ? row.id : Number(row.id);
  if (!Number.isInteger(id) || id <= 0) return null;

  const photos = Array.isArray(row.photos)
    ? row.photos
        .filter((photo) => photo && typeof photo === 'object')
        .map((photo) => {
          const entry = photo as Record<string, unknown>;
          return {
            id: typeof entry.id === 'number' ? entry.id : Number(entry.id),
            url: typeof entry.url === 'string' ? entry.url : null,
            caption: typeof entry.caption === 'string' ? entry.caption : null,
          };
        })
        .filter((photo) => typeof photo.url === 'string' && photo.url.length > 0)
    : [];

  return {
    id,
    customer_name: typeof row.customer_name === 'string' ? row.customer_name : '',
    site_location: typeof row.site_location === 'string' ? row.site_location : '',
    site_address: typeof row.site_address === 'string' ? row.site_address : null,
    serviced_area: typeof row.serviced_area === 'string' ? row.serviced_area : '',
    work_performed: typeof row.work_performed === 'string' ? row.work_performed : '',
    job_date: typeof row.job_date === 'string' ? row.job_date : null,
    status: typeof row.status === 'string' ? row.status : 'completed',
    amount: typeof row.amount === 'string' ? row.amount : null,
    materials: row.materials ?? null,
    service_rate_id: typeof row.service_rate_id === 'number' ? row.service_rate_id : null,
    client_phone: typeof row.client_phone === 'string' ? row.client_phone : null,
    client_email: typeof row.client_email === 'string' ? row.client_email : null,
    client_address: typeof row.client_address === 'string' ? row.client_address : null,
    photos,
  };
}

export function normalizeHistoryLogs(rows: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(rows)) return [];
  const normalized: Array<Record<string, unknown>> = [];
  for (const row of rows) {
    const entry = normalizeHistoryLog(row);
    if (entry) normalized.push(entry);
  }
  return normalized;
}
