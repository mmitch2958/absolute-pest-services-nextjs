import twilio from 'twilio';

const accountSid = process.env.TWILIO_ACCOUNT_SID;
const authToken = process.env.TWILIO_AUTH_TOKEN;
const fromNumber = process.env.TWILIO_PHONE_NUMBER;

const officeRaw = process.env.SMS_RECIPIENT_OFFICE ?? '';
const personalRaw = process.env.SMS_RECIPIENT_PERSONAL ?? '';

type SmsEnvironment = Record<string, string | undefined>;

function smsConfiguration(env: SmsEnvironment = process.env): boolean {
  return env.APS_SMS_ENABLED === 'true' &&
    Boolean(env.TWILIO_ACCOUNT_SID && env.TWILIO_AUTH_TOKEN && env.TWILIO_PHONE_NUMBER);
}

// Normalise to E.164 — strips non-digits and prepends +1 if 10 digits
function toE164(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return null;
}

const RECIPIENTS = [toE164(officeRaw), toE164(personalRaw)].filter(Boolean) as string[];

function getClient() {
  if (!smsConfiguration()) return null;
  return twilio(accountSid, authToken);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function sendOne(to: string, body: string): Promise<void> {
  const client = getClient();
  if (!client || !fromNumber) {
    console.warn('[sms] SMS disabled or not configured — skipping SMS to', to);
    return;
  }
  try {
    await client.messages.create({ from: fromNumber, to, body });
    console.log('[sms] Sent to', to);
  } catch (err: unknown) {
    console.error('[sms] Failed to send to', to, errorMessage(err));
  }
}

async function sendToAll(body: string): Promise<void> {
  if (RECIPIENTS.length === 0) {
    console.warn('[sms] No valid SMS recipients configured');
    return;
  }
  await Promise.all(RECIPIENTS.map((to) => sendOne(to, body)));
}

export async function sendContactFormSMS(data: {
  name: string;
  phone: string;
  service: string;
  address: string;
}): Promise<void> {
  const body =
    `🐛 New APS Lead\n` +
    `Name: ${data.name}\n` +
    `Phone: ${data.phone}\n` +
    `Service: ${data.service}\n` +
    `Address: ${data.address}`;
  await sendToAll(body);
}

/** Send an invoice link to a single customer phone (E.164 normalized internally). */
export async function sendInvoiceSMSToCustomer(data: {
  phone: string;
  customerName: string;
  invoiceNumber: string;
  total: string;
  invoiceUrl: string;
}): Promise<{ success: boolean; error?: string }> {
  const client = getClient();
  if (!client || !fromNumber) {
    return { success: false, error: 'SMS service not configured' };
  }
  const to = toE164(data.phone);
  if (!to) return { success: false, error: 'Invalid phone number' };

  const body =
    `Hi ${data.customerName.split(' ')[0]}, your invoice ${data.invoiceNumber} from ` +
    `Absolute Pest Services is ready: $${parseFloat(data.total).toFixed(2)}\n\n` +
    `View & pay: ${data.invoiceUrl}`;

  try {
    await client.messages.create({ from: fromNumber, to, body });
    return { success: true };
  } catch (err: unknown) {
    const message = errorMessage(err);
    console.error('[sms] sendInvoiceSMSToCustomer failed:', message);
    return { success: false, error: message || 'SMS send failed' };
  }
}

export async function sendJobLogSMS(data: {
  employeeName: string;
  customerName: string;
  siteLocation: string;
  jobDate: string;
}): Promise<void> {
  const formatted = new Date(data.jobDate).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'America/New_York',
  });
  const body =
    `📋 Job Log Submitted\n` +
    `Tech: ${data.employeeName}\n` +
    `Customer: ${data.customerName}\n` +
    `Site: ${data.siteLocation}\n` +
    `Date: ${formatted}`;
  await sendToAll(body);
}

// ---------------------------------------------------------------------------
// Customer reminders (ported from the legacy APS reminder service)
// ---------------------------------------------------------------------------

export function isSMSConfigured(env: SmsEnvironment = process.env): boolean {
  return smsConfiguration(env);
}

export interface AppointmentReminderSMS {
  phone: string;
  serviceType: string;
  appointmentDate: Date;
  address?: string | null;
  reminderType: '24h' | 'same_day';
}

/** One-off reminder text to a customer's mobile number. */
export async function sendAppointmentReminderSMS(
  data: AppointmentReminderSMS,
): Promise<{ success: boolean; error?: string }> {
  const client = getClient();
  if (!client || !fromNumber) {
    return { success: false, error: 'SMS service not configured' };
  }
  const to = toE164(data.phone);
  if (!to) return { success: false, error: 'Invalid phone number' };

  const when = new Date(data.appointmentDate).toLocaleString('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
  const lead = data.reminderType === '24h' ? 'Reminder: your' : 'Today: your';
  const body =
    `Absolute Pest Services ${lead} ${data.serviceType} appointment is ${when}.` +
    `${data.address ? ` Address: ${data.address}.` : ''}` +
    ` To reschedule, call (484) 643-2225. Reply STOP to unsubscribe.`;

  try {
    await client.messages.create({ from: fromNumber, to, body });
    return { success: true };
  } catch (err: unknown) {
    const message = errorMessage(err);
    console.error('[sms] sendAppointmentReminderSMS failed:', message);
    return { success: false, error: message || 'SMS send failed' };
  }
}
