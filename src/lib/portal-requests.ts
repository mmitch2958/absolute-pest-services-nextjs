/**
 * Pure rules for customer portal self-service (STE-540 P7).
 *
 * Holds the appointment, service-request, invoice and profile rules so the API
 * routes, the server-rendered pages and the tests all describe the same policy.
 * Nothing here touches the database or the network.
 */

export const PORTAL_TIME_ZONE = 'America/New_York';

/** Service labels match the public request form so office staff see one vocabulary. */
export const PORTAL_SERVICES = [
  { value: 'pest-control', label: 'General Pest Control' },
  { value: 'wildlife-control', label: 'Wildlife Control' },
  { value: 'carpenter-bee-treatment', label: 'Carpenter Bee Treatment' },
  { value: 'wasp-hornet-removal', label: 'Wasp & Hornet Removal' },
  { value: 'bed-bug-treatment', label: 'Bed Bug Treatment' },
  { value: 'termite-treatment', label: 'Termite Treatment' },
  { value: 'bat-removal', label: 'Bat Removal' },
  { value: 'rodent-control', label: 'Rodent Control' },
  { value: 'ant-wasp', label: 'Ants & Wasps' },
  { value: 'other', label: 'Other / Not Sure' },
] as const;

export const PORTAL_SERVICE_LABELS = PORTAL_SERVICES.map((service) => service.label);

export const PORTAL_TIME_SLOTS = [
  '8:00 AM - 10:00 AM',
  '10:00 AM - 12:00 PM',
  '12:00 PM - 2:00 PM',
  '2:00 PM - 4:00 PM',
  '4:00 PM - 6:00 PM',
] as const;

export const PORTAL_URGENCIES = ['low', 'medium', 'high', 'emergency'] as const;
export const PORTAL_PRIORITIES = ['low', 'medium', 'high', 'emergency'] as const;

export const MAX_ADDRESS_LENGTH = 300;
export const MAX_CITY_LENGTH = 100;
export const MAX_MESSAGE_LENGTH = 2000;
export const MAX_DESCRIPTION_LENGTH = 2000;

const ISO_DAY = /^(\d{4})-(\d{2})-(\d{2})$/;

export type PortalValidation<T> =
  | { ok: true; value: T }
  | { ok: false; error: string; field?: string };

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function collapse(value: unknown): string {
  return text(value).trim().replace(/\s+/g, ' ');
}

/**
 * The calendar day (YYYY-MM-DD) of an instant in the business time zone.
 * Uses `en-CA` because it formats as YYYY-MM-DD.
 */
export function calendarDate(date: Date, timeZone: string = PORTAL_TIME_ZONE): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * The earliest date a customer may request: tomorrow in business time.
 * Legacy compared against server-local midnight, which could accept or refuse
 * a same-day request depending on where the process happened to run.
 */
export function earliestAppointmentDate(
  now: Date = new Date(),
  timeZone: string = PORTAL_TIME_ZONE,
): string {
  const today = calendarDate(now, timeZone);
  const [year, month, day] = today.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return next.toISOString().slice(0, 10);
}

/** True only for a real calendar day in YYYY-MM-DD form (rejects 2026-02-30). */
export function isValidIsoDay(value: string): boolean {
  const match = ISO_DAY.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

/** Day used in a `<input type="date">` value. */
export function appointmentDateValue(value: string): Date {
  return new Date(`${value}T12:00:00.000Z`);
}

export interface PortalAppointmentInput {
  serviceType: string;
  preferredDate: string;
  preferredTime: string;
  urgency: string;
  address: string;
  city: string;
  message: string | null;
}

export function validateAppointmentInput(
  body: unknown,
  now: Date = new Date(),
): PortalValidation<PortalAppointmentInput> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Appointment details are required.' };
  }
  const record = body as Record<string, unknown>;

  const serviceType = collapse(record.serviceType);
  if (!serviceType) {
    return { ok: false, error: 'Select a service.', field: 'serviceType' };
  }
  if (!(PORTAL_SERVICE_LABELS as readonly string[]).includes(serviceType)) {
    return { ok: false, error: 'Select a service from the list.', field: 'serviceType' };
  }

  const preferredDate = collapse(record.preferredDate);
  if (!preferredDate) {
    return { ok: false, error: 'Choose a preferred date.', field: 'preferredDate' };
  }
  if (!isValidIsoDay(preferredDate)) {
    return { ok: false, error: 'Enter a valid date.', field: 'preferredDate' };
  }
  const earliest = earliestAppointmentDate(now);
  if (preferredDate < earliest) {
    return {
      ok: false,
      error: 'Appointments must be requested at least one day in advance.',
      field: 'preferredDate',
    };
  }

  const preferredTime = collapse(record.preferredTime);
  if (!preferredTime) {
    return { ok: false, error: 'Choose a preferred time window.', field: 'preferredTime' };
  }
  if (!(PORTAL_TIME_SLOTS as readonly string[]).includes(preferredTime)) {
    return { ok: false, error: 'Choose a time window from the list.', field: 'preferredTime' };
  }

  const urgency = collapse(record.urgency).toLowerCase();
  if (!urgency) {
    return { ok: false, error: 'Choose how urgent the request is.', field: 'urgency' };
  }
  if (!(PORTAL_URGENCIES as readonly string[]).includes(urgency)) {
    return { ok: false, error: 'Choose an urgency from the list.', field: 'urgency' };
  }

  const address = collapse(record.address);
  if (address.length < 3) {
    return { ok: false, error: 'Enter the service address.', field: 'address' };
  }
  if (address.length > MAX_ADDRESS_LENGTH) {
    return { ok: false, error: 'The address is too long.', field: 'address' };
  }

  const city = collapse(record.city);
  if (city.length < 2) {
    return { ok: false, error: 'Enter the city.', field: 'city' };
  }
  if (city.length > MAX_CITY_LENGTH) {
    return { ok: false, error: 'The city is too long.', field: 'city' };
  }

  const message = collapse(record.message).slice(0, MAX_MESSAGE_LENGTH);

  return {
    ok: true,
    value: { serviceType, preferredDate, preferredTime, urgency, address, city, message: message || null },
  };
}

export interface PortalServiceRequestInput {
  serviceType: string;
  description: string;
  address: string;
  city: string;
  priority: string;
}

export function validateServiceRequestInput(
  body: unknown,
): PortalValidation<PortalServiceRequestInput> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Request details are required.' };
  }
  const record = body as Record<string, unknown>;

  const serviceType = collapse(record.serviceType);
  if (!serviceType) {
    return { ok: false, error: 'Select a service.', field: 'serviceType' };
  }
  if (!(PORTAL_SERVICE_LABELS as readonly string[]).includes(serviceType)) {
    return { ok: false, error: 'Select a service from the list.', field: 'serviceType' };
  }

  const description = collapse(record.description);
  if (description.length < 10) {
    return {
      ok: false,
      error: 'Describe the problem in at least 10 characters.',
      field: 'description',
    };
  }
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    return { ok: false, error: 'The description is too long.', field: 'description' };
  }

  const address = collapse(record.address);
  if (address.length < 3) {
    return { ok: false, error: 'Enter the service address.', field: 'address' };
  }
  if (address.length > MAX_ADDRESS_LENGTH) {
    return { ok: false, error: 'The address is too long.', field: 'address' };
  }

  const city = collapse(record.city);
  if (city.length < 2) {
    return { ok: false, error: 'Enter the city.', field: 'city' };
  }
  if (city.length > MAX_CITY_LENGTH) {
    return { ok: false, error: 'The city is too long.', field: 'city' };
  }

  const priority = collapse(record.priority).toLowerCase();
  if (!priority) {
    return { ok: false, error: 'Choose a priority.', field: 'priority' };
  }
  if (!(PORTAL_PRIORITIES as readonly string[]).includes(priority)) {
    return { ok: false, error: 'Choose a priority from the list.', field: 'priority' };
  }

  return {
    ok: true,
    value: { serviceType, description, address, city, priority },
  };
}

export interface OpenRequestLike {
  serviceType: string;
  address: string;
  status: string;
}

/** Same service at the same address while a request is still open. */
export function hasOpenDuplicateRequest(
  existing: readonly OpenRequestLike[],
  candidate: { serviceType: string; address: string },
): boolean {
  const service = candidate.serviceType.trim().toLowerCase();
  const address = candidate.address.trim().toLowerCase().replace(/\s+/g, ' ');
  return existing.some((request) => {
    const status = request.status.trim().toLowerCase();
    if (status !== 'pending' && status !== 'scheduled') return false;
    return (
      request.serviceType.trim().toLowerCase() === service &&
      request.address.trim().toLowerCase().replace(/\s+/g, ' ') === address
    );
  });
}

const UNPAID_INVOICE_STATUSES = new Set(['sent', 'viewed', 'overdue']);

export function isPortalVisibleInvoice(status: string): boolean {
  const normalized = status.trim().toLowerCase();
  return normalized !== 'draft' && normalized !== 'void';
}

export interface PortalInvoiceLike {
  status: string;
  dueDate: string | Date;
  issueDate: string | Date;
}

/**
 * Overdue first, then unpaid by due date, then paid/other by issue date.
 * Returns a new array so callers never mutate the query result.
 */
export function sortInvoicesForPortal<T extends PortalInvoiceLike>(invoices: readonly T[]): T[] {
  function rank(status: string): number {
    const normalized = status.trim().toLowerCase();
    if (normalized === 'overdue') return 0;
    if (UNPAID_INVOICE_STATUSES.has(normalized)) return 1;
    return 2;
  }
  function time(value: string | Date): number {
    const date = value instanceof Date ? value : new Date(value);
    const result = date.getTime();
    return Number.isFinite(result) ? result : 0;
  }
  return [...invoices].sort((a, b) => {
    const rankA = rank(a.status);
    const rankB = rank(b.status);
    if (rankA !== rankB) return rankA - rankB;
    if (rankA === 1) return time(a.dueDate) - time(b.dueDate);
    return time(b.issueDate) - time(a.issueDate);
  });
}

export interface InvoiceBalance {
  outstanding: string;
  hasOverdue: boolean;
}

/** Outstanding balance across invoices the customer can see. */
export function invoiceBalance(invoices: readonly { status: string; total: string | number }[]): InvoiceBalance {
  let cents = 0;
  let hasOverdue = false;
  for (const invoice of invoices) {
    const status = invoice.status.trim().toLowerCase();
    if (!UNPAID_INVOICE_STATUSES.has(status)) continue;
    if (status === 'overdue') hasOverdue = true;
    const amount = Number.parseFloat(String(invoice.total));
    if (Number.isFinite(amount)) cents += Math.round(amount * 100);
  }
  return { outstanding: (cents / 100).toFixed(2), hasOverdue };
}

export interface PortalProfileInput {
  firstName: string;
  lastName: string;
  phone: string | null;
  address: string | null;
}

const MAX_NAME_LENGTH = 100;
const MAX_PHONE_LENGTH = 40;

export function validateProfileInput(body: unknown): PortalValidation<PortalProfileInput> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Profile details are required.' };
  }
  const record = body as Record<string, unknown>;

  const firstName = collapse(record.firstName);
  if (!firstName) {
    return { ok: false, error: 'First name is required.', field: 'firstName' };
  }
  if (firstName.length > MAX_NAME_LENGTH) {
    return { ok: false, error: 'First name is too long.', field: 'firstName' };
  }

  const lastName = collapse(record.lastName);
  if (!lastName) {
    return { ok: false, error: 'Last name is required.', field: 'lastName' };
  }
  if (lastName.length > MAX_NAME_LENGTH) {
    return { ok: false, error: 'Last name is too long.', field: 'lastName' };
  }

  const phone = collapse(record.phone);
  if (phone.length > MAX_PHONE_LENGTH) {
    return { ok: false, error: 'Phone number is too long.', field: 'phone' };
  }

  const address = collapse(record.address);
  if (address.length > MAX_ADDRESS_LENGTH) {
    return { ok: false, error: 'The address is too long.', field: 'address' };
  }

  return {
    ok: true,
    value: {
      firstName,
      lastName,
      phone: phone || null,
      address: address || null,
    },
  };
}

/** Formats a stored timestamp for the portal, always in business time. */
export function formatPortalDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: PORTAL_TIME_ZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date);
}

export function formatPortalDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-US', {
    timeZone: PORTAL_TIME_ZONE,
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatPortalMoney(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number.parseFloat(String(value));
  if (!Number.isFinite(amount)) return '—';
  return amount.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

export const APPOINTMENT_STATUS_LABELS: Record<string, string> = {
  pending: 'Pending',
  scheduled: 'Scheduled',
  'in-progress': 'In progress',
  completed: 'Completed',
  cancelled: 'Cancelled',
  sent: 'Sent',
  viewed: 'Viewed',
  paid: 'Paid',
  overdue: 'Overdue',
};

export function statusLabel(status: string): string {
  const normalized = status.trim().toLowerCase();
  return APPOINTMENT_STATUS_LABELS[normalized] ?? status;
}
