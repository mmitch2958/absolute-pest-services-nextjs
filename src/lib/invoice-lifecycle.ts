/**
 * Invoice lifecycle rules (SC-INV-001), ported from the legacy
 * `server/invoiceStateMachine.ts` and extended with the field rules the
 * admin PATCH route needs: required void reason, payment amount checks and
 * the server-side timestamps that belong to each status.
 *
 * Pure module: no database, no environment, no clock reads unless a caller
 * passes one in. Everything here is unit tested in
 * `scripts/invoice-lifecycle.test.ts`.
 */

export const INVOICE_STATUSES = ['draft', 'sent', 'viewed', 'overdue', 'paid', 'void'] as const;

export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

/** Allowed transitions per SC-INV-001. `paid` and `void` are terminal. */
export const ALLOWED_TRANSITIONS: Record<InvoiceStatus, readonly InvoiceStatus[]> = {
  draft: ['sent', 'void'],
  sent: ['viewed', 'overdue', 'paid', 'void'],
  viewed: ['overdue', 'paid', 'void'],
  overdue: ['paid', 'void'],
  paid: [],
  void: [],
};

export function isInvoiceStatus(value: unknown): value is InvoiceStatus {
  return typeof value === 'string' && (INVOICE_STATUSES as readonly string[]).includes(value);
}

export function isTransitionAllowed(from: InvoiceStatus, to: InvoiceStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function allowedNextStatuses(from: InvoiceStatus): readonly InvoiceStatus[] {
  return ALLOWED_TRANSITIONS[from];
}

export function isTerminalStatus(status: InvoiceStatus): boolean {
  return status === 'paid' || status === 'void';
}

export type InvoiceTransitionCode =
  | 'INVALID_STATUS'
  | 'INVALID_TRANSITION'
  | 'MISSING_VOID_REASON'
  | 'INVALID_PAYMENT_AMOUNT'
  | 'PAYMENT_EXCEEDS_TOTAL';

export class InvoiceTransitionError extends Error {
  code: InvoiceTransitionCode;
  status: number;

  constructor(code: InvoiceTransitionCode, message: string, status: 400 | 409 = 400) {
    super(message);
    this.name = 'InvoiceTransitionError';
    this.code = code;
    this.status = status;
  }
}

export interface TransitionInput {
  current: InvoiceStatus;
  next: InvoiceStatus;
  voidReason?: string | null;
  /** Raw payment amount from the request body (string or number). */
  paymentAmount?: string | number | null;
  /** Invoice total, used to refuse an obvious overpayment typo. */
  total?: string | number | null;
}

export interface TransitionPlan {
  /** True when the requested status equals the current status (safe retry). */
  unchanged: boolean;
  from: InvoiceStatus;
  to: InvoiceStatus;
  /** Columns that must be set to NOW() if they are still null. */
  stamps: Array<'sent_at' | 'viewed_at' | 'paid_at'>;
  /** Human-readable audit note for `invoice_status_logs`. */
  note: string;
  voidReason: string | null;
  /** Normalized `0.00`-style amount, or null when not supplied. */
  paymentAmount: string | null;
}

function parseAmount(value: string | number | null | undefined): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(n)) return null;
  return n;
}

export function normalizeAmount(value: string | number | null | undefined): string | null {
  const n = parseAmount(value);
  if (n === null) return null;
  return (Math.round(n * 100) / 100).toFixed(2);
}

const STATUS_STAMPS: Partial<Record<InvoiceStatus, 'sent_at' | 'viewed_at' | 'paid_at'>> = {
  sent: 'sent_at',
  viewed: 'viewed_at',
  paid: 'paid_at',
};

const STATUS_NOTES: Partial<Record<InvoiceStatus, string>> = {
  sent: 'Invoice marked sent by admin',
  viewed: 'Invoice marked viewed by admin',
  overdue: 'Invoice marked overdue by admin',
  paid: 'Invoice marked paid by admin',
  void: 'Invoice voided by admin',
};

/**
 * Validates a requested status change and returns everything the route needs
 * to write it. Throws `InvoiceTransitionError` for anything the state machine
 * refuses, so the route only has to translate `status` and `message` to JSON.
 */
export function planInvoiceTransition(input: TransitionInput): TransitionPlan {
  const { current, next } = input;

  if (!isInvoiceStatus(next)) {
    throw new InvoiceTransitionError(
      'INVALID_STATUS',
      `Unknown invoice status "${String(next)}". Expected one of: ${INVOICE_STATUSES.join(', ')}.`,
      400,
    );
  }

  if (next === current) {
    return {
      unchanged: true,
      from: current,
      to: current,
      stamps: [],
      note: 'Status already current; no change recorded',
      voidReason: null,
      paymentAmount: normalizeAmount(input.paymentAmount),
    };
  }

  if (!isTransitionAllowed(current, next)) {
    const allowed = ALLOWED_TRANSITIONS[current];
    const allowedText = allowed.length > 0 ? allowed.join(', ') : 'none (terminal status)';
    throw new InvoiceTransitionError(
      'INVALID_TRANSITION',
      `Cannot change invoice status from "${current}" to "${next}". Allowed from "${current}": ${allowedText}.`,
      409,
    );
  }

  let voidReason: string | null = null;
  if (next === 'void') {
    const reason = typeof input.voidReason === 'string' ? input.voidReason.trim() : '';
    if (reason.length < 3) {
      throw new InvoiceTransitionError(
        'MISSING_VOID_REASON',
        'A void reason of at least 3 characters is required to void an invoice.',
        400,
      );
    }
    if (reason.length > 500) {
      throw new InvoiceTransitionError(
        'MISSING_VOID_REASON',
        'The void reason must be 500 characters or fewer.',
        400,
      );
    }
    voidReason = reason;
  }

  let paymentAmount: string | null = null;
  if (next === 'paid' && input.paymentAmount !== undefined && input.paymentAmount !== null && input.paymentAmount !== '') {
    const amount = parseAmount(input.paymentAmount);
    if (amount === null || amount < 0) {
      throw new InvoiceTransitionError(
        'INVALID_PAYMENT_AMOUNT',
        'The payment amount must be a number of 0 or more.',
        400,
      );
    }
    const total = parseAmount(input.total);
    if (total !== null && amount > total + 0.005) {
      throw new InvoiceTransitionError(
        'PAYMENT_EXCEEDS_TOTAL',
        `The payment amount $${amount.toFixed(2)} is more than the invoice total $${total.toFixed(2)}.`,
        400,
      );
    }
    paymentAmount = (Math.round(amount * 100) / 100).toFixed(2);
  } else if (input.paymentAmount !== undefined && input.paymentAmount !== null && input.paymentAmount !== '') {
    paymentAmount = normalizeAmount(input.paymentAmount);
    if (paymentAmount === null) {
      throw new InvoiceTransitionError(
        'INVALID_PAYMENT_AMOUNT',
        'The payment amount must be a number of 0 or more.',
        400,
      );
    }
  }

  const stamp = STATUS_STAMPS[next];
  const note = STATUS_NOTES[next] ?? `Status changed to ${next}`;

  return {
    unchanged: false,
    from: current,
    to: next,
    stamps: stamp ? [stamp] : [],
    note,
    voidReason,
    paymentAmount,
  };
}
