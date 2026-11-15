/**
 * Job-log input validation.
 *
 * Field technicians post job logs with a date string and a free-text amount.
 * Before this module the API called `new Date(jobDate).toISOString()` directly,
 * so an invalid date threw a RangeError and surfaced as a generic 500, and a
 * missing amount silently became the schema's `200.00` default.
 *
 * These helpers normalize once, before any write, and return messages that the
 * field UI can show as-is.
 */

export class JobLogValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'JobLogValidationError';
  }
}

/**
 * Parse a required job date.
 *
 * Accepts the `YYYY-MM-DD` value produced by `<input type="date">`, a full ISO
 * string, a Date, or a finite epoch value. Rejects everything else instead of
 * letting `toISOString()` throw at the database boundary.
 */
export function parseJobDate(value: unknown): Date {
  if (value instanceof Date) {
    if (!Number.isNaN(value.getTime())) return value;
    throw new JobLogValidationError('Enter a valid job date.');
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = new Date(value.trim());
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  throw new JobLogValidationError('Enter a valid job date.');
}

/**
 * Normalize an amount into a two-decimal string.
 *
 * `required` is used on the create path: the job log must state what was charged
 * instead of inheriting the `200.00` column default. Optional updates may clear
 * the amount by sending an empty value.
 */
export function parseAmount(value: unknown, options: { required: true }): string;
export function parseAmount(value: unknown, options?: { required?: boolean }): string | null;
export function parseAmount(value: unknown, options: { required?: boolean } = {}): string | null {
  const { required = false } = options;

  if (value === undefined || value === null) {
    if (required) throw new JobLogValidationError('Enter the amount charged for this job.');
    return null;
  }

  const raw = String(value).trim();
  if (raw === '') {
    if (required) throw new JobLogValidationError('Enter the amount charged for this job.');
    return null;
  }

  if (!/^\d+(\.\d{1,2})?$/.test(raw)) {
    throw new JobLogValidationError('Enter a valid amount with up to 2 decimal places.');
  }

  const amount = Number(raw);
  if (!Number.isFinite(amount) || amount < 0 || amount > 99999999.99) {
    throw new JobLogValidationError('Enter a valid amount between 0 and 99999999.99.');
  }

  return amount.toFixed(2);
}

/** True when an unknown error is a validation failure safe to show to the caller. */
export function isJobLogValidationError(error: unknown): error is JobLogValidationError {
  return error instanceof JobLogValidationError;
}
