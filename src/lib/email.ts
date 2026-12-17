import { sendGridMail } from './sendgrid';
import { sendSmtp2goMail } from './smtp2go';
import { formatAppointmentWhen } from './reminder-rules';

if (!process.env.SENDGRID_API_KEY) {
  console.warn('[email] SENDGRID_API_KEY is not set — emails will be skipped');
}

const FROM_EMAIL = 'rob@absolutepestservices.com';
const NOTIFY_EMAILS = [
  'rob@absolutepestservices.com',
  'mike@steelcity-ai.com',
  'rmitch21@gmail.com',
];

interface EmailParams {
  to: string;
  subject: string;
  html: string;
  text: string;
}

type ContactFormNotificationData = {
  name: string;
  email: string;
  phone: string;
  service: string;
  address: string;
  message?: string | null;
};

type ContactFormEmailContent = Omit<EmailParams, 'to'>;

function buildContactFormEmail(data: ContactFormNotificationData): ContactFormEmailContent {
  const subject = `New Service Request — ${data.service} (${data.address})`;

  const html = `
    <h2 style="color:#1f2937;">New Service Request</h2>
    <table style="border-collapse:collapse;width:100%;font-family:sans-serif;font-size:14px;">
      <tr><td style="padding:6px 12px;font-weight:bold;width:120px;">Name</td><td style="padding:6px 12px;">${data.name}</td></tr>
      <tr style="background:#f9fafb;"><td style="padding:6px 12px;font-weight:bold;">Email</td><td style="padding:6px 12px;"><a href="mailto:${data.email}">${data.email}</a></td></tr>
      <tr><td style="padding:6px 12px;font-weight:bold;">Phone</td><td style="padding:6px 12px;"><a href="tel:${data.phone}">${data.phone}</a></td></tr>
      <tr style="background:#f9fafb;"><td style="padding:6px 12px;font-weight:bold;">Service</td><td style="padding:6px 12px;">${data.service}</td></tr>
      <tr><td style="padding:6px 12px;font-weight:bold;">Address</td><td style="padding:6px 12px;">${data.address}</td></tr>
      ${data.message ? `<tr style="background:#f9fafb;"><td style="padding:6px 12px;font-weight:bold;">Message</td><td style="padding:6px 12px;">${data.message}</td></tr>` : ''}
    </table>
    <hr style="margin-top:24px;border:none;border-top:1px solid #e5e7eb;">
    <p style="color:#9ca3af;font-size:11px;">Submitted via absolutepestservices.com contact form.</p>
  `;

  const text = `New Service Request
Name: ${data.name}
Email: ${data.email}
Phone: ${data.phone}
Service: ${data.service}
${data.message ? `Message: ${data.message}` : ''}`;

  return { subject, html, text };
}

async function sendOne(params: EmailParams): Promise<boolean> {
  if (!process.env.SENDGRID_API_KEY) return false;
  try {
    await sendGridMail({ from: FROM_EMAIL, ...params });
    return true;
  } catch (err: unknown) {
    console.error(`[email] Failed to send to ${params.to}:`, err);
    return false;
  }
}

export async function sendContactFormNotification(data: {
  name: string;
  email: string;
  phone: string;
  service: string;
  address: string;
  message?: string | null;
}): Promise<void> {
  const content = buildContactFormEmail(data);

  await Promise.all(
    NOTIFY_EMAILS.map((to) => sendOne({ to, ...content }))
  );
}

export async function sendPublicServiceRequestNotification(
  data: ContactFormNotificationData,
): Promise<{ provider: 'sendgrid' | 'smtp2go'; attempted: number; accepted: number; failed: number }> {
  const provider = process.env.APS_FORM_NOTIFICATION_PROVIDER;

  if (provider === undefined || provider === '' || provider === 'sendgrid') {
    const results = await Promise.all(
      NOTIFY_EMAILS.map((to) => sendOne({ to, ...buildContactFormEmail(data) })),
    );
    return {
      provider: 'sendgrid',
      attempted: results.length,
      accepted: results.filter(Boolean).length,
      failed: results.filter((result) => !result).length,
    };
  }

  if (provider !== 'smtp2go') {
    throw new Error('Unsupported APS form notification provider');
  }

  const content = buildContactFormEmail(data);
  const results = await Promise.allSettled(
    NOTIFY_EMAILS.map((to) =>
      sendSmtp2goMail({
        sender: FROM_EMAIL,
        to,
        ...content,
      }),
    ),
  );
  const accepted = results.filter((result) => result.status === 'fulfilled').length;
  const failed = results.length - accepted;

  if (failed > 0) {
    const failuresByCategory: Record<string, number> = {};
    for (const result of results) {
      if (result.status !== 'rejected') continue;
      const message = result.reason instanceof Error ? result.reason.message : '';
      const httpStatus = /^SMTP2GO rejected email \(HTTP (\d{3})\)$/.exec(message)?.[1];
      const category = httpStatus
        ? `http_${httpStatus}`
        : message.startsWith('SMTP2GO accepted HTTP 200 but reported')
          ? 'provider_rejected_recipient'
          : message === 'SMTP2GO_API_KEY is not configured'
            ? 'missing_api_key'
            : message.startsWith('SMTP2GO returned')
              ? 'invalid_provider_response'
              : 'network_or_timeout';
      failuresByCategory[category] = (failuresByCategory[category] ?? 0) + 1;
    }
    console.error('[Service Request] SMTP2GO notification results:', {
      accepted,
      failed,
      failuresByCategory,
    });
  }

  return { provider: 'smtp2go', attempted: results.length, accepted, failed };
}

export async function sendInvoiceToCustomer(data: {
  to: string;
  cc?: string[];
  ccInternal?: boolean;
  customerName: string;
  invoiceNumber: string;
  total: string;
  dueDate: string;
  invoiceUrl: string;
  personalMessage?: string;
  paymentMethods?: string[];
}): Promise<{ success: boolean; error?: string }> {
  if (!process.env.SENDGRID_API_KEY) {
    return { success: false, error: 'Email service not configured' };
  }

  const formattedDue = new Date(data.dueDate).toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
    timeZone: 'America/New_York',
  });
  const methods = (data.paymentMethods ?? ['Cash', 'Credit', 'Debit', 'Zelle', 'Cash App', 'PayPal']).join(', ');
  const subject = `Invoice ${data.invoiceNumber} from Absolute Pest Services — $${parseFloat(data.total).toFixed(2)}`;

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#1f2937;">
      <h2 style="color:#16a34a;margin-bottom:8px;">Thank you, ${data.customerName}!</h2>
      <p style="font-size:14px;line-height:1.6;">
        Your invoice from Absolute Pest Services is ready. You can view and print it at the link below.
      </p>
      ${data.personalMessage ? `
        <div style="background:#f9fafb;border-left:3px solid #16a34a;padding:12px 16px;margin:16px 0;font-size:14px;line-height:1.6;white-space:pre-wrap;">
          ${data.personalMessage}
        </div>` : ''}
      <table style="border-collapse:collapse;width:100%;font-size:14px;margin:20px 0;">
        <tr><td style="padding:8px 0;color:#6b7280;">Invoice #</td><td style="padding:8px 0;font-weight:600;">${data.invoiceNumber}</td></tr>
        <tr><td style="padding:8px 0;color:#6b7280;">Amount Due</td><td style="padding:8px 0;font-weight:600;">$${parseFloat(data.total).toFixed(2)}</td></tr>
        <tr><td style="padding:8px 0;color:#6b7280;">Due Date</td><td style="padding:8px 0;">${formattedDue}</td></tr>
      </table>
      <div style="text-align:center;margin:28px 0;">
        <a href="${data.invoiceUrl}"
           style="display:inline-block;padding:12px 28px;background:#16a34a;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">
          View Invoice
        </a>
      </div>
      <p style="font-size:13px;color:#6b7280;line-height:1.6;">
        <strong>Accepted payment methods:</strong> ${methods}
      </p>
      <hr style="margin:24px 0;border:none;border-top:1px solid #e5e7eb;">
      <p style="font-size:12px;color:#9ca3af;line-height:1.6;">
        Questions? Reply to this email or call us. Thank you for choosing Absolute Pest Services.<br>
        <em>absolutepestservices.com</em>
      </p>
    </div>
  `;

  const text = `Thank you, ${data.customerName}!

Your invoice ${data.invoiceNumber} from Absolute Pest Services is ready.

Amount Due: $${parseFloat(data.total).toFixed(2)}
Due Date: ${formattedDue}

View your invoice: ${data.invoiceUrl}

${data.personalMessage ? `\n${data.personalMessage}\n` : ''}
Accepted payment methods: ${methods}

Questions? Reply to this email or call us.
- Absolute Pest Services`;

  try {
    const mail = {
      from: FROM_EMAIL,
      to: data.to,
      subject,
      html,
      text,
      ...(data.cc && data.cc.length > 0 ? { cc: data.cc } : {}),
    };
    await sendGridMail(mail);
    if (data.ccInternal) {
      // Send a copy to office
      await sendGridMail({
        from: FROM_EMAIL,
        to: 'rob@absolutepestservices.com',
        subject: `[Copy] ${subject}`,
        html, text,
      });
    }
    return { success: true };
  } catch (err: unknown) {
    console.error('[email] sendInvoiceToCustomer failed:', err);
    return {
      success: false,
      error: err instanceof Error ? err.message : 'Email send failed',
    };
  }
}

export async function sendJobLogNotification(data: {
  employeeName: string;
  customerName: string;
  siteLocation: string;
  siteAddress?: string | null;
  servicedArea: string;
  workPerformed: string;
  jobDate: string;
  amount?: string | null;
}): Promise<void> {
  const formattedDate = new Date(data.jobDate).toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'America/New_York',
  });

  const subject = `Field Job Log — ${data.customerName} — ${formattedDate}`;

  const html = `
    <h2 style="color:#1f2937;">New Field Job Log Entry</h2>
    <table style="border-collapse:collapse;width:100%;font-family:sans-serif;font-size:14px;">
      <tr><td style="padding:6px 12px;font-weight:bold;width:160px;">Technician</td><td style="padding:6px 12px;">${data.employeeName}</td></tr>
      <tr style="background:#f9fafb;"><td style="padding:6px 12px;font-weight:bold;">Customer</td><td style="padding:6px 12px;">${data.customerName}</td></tr>
      <tr><td style="padding:6px 12px;font-weight:bold;">Site Location</td><td style="padding:6px 12px;">${data.siteLocation}</td></tr>
      ${data.siteAddress ? `<tr style="background:#f9fafb;"><td style="padding:6px 12px;font-weight:bold;">Address</td><td style="padding:6px 12px;">${data.siteAddress}</td></tr>` : ''}
      <tr><td style="padding:6px 12px;font-weight:bold;">Serviced Area</td><td style="padding:6px 12px;">${data.servicedArea}</td></tr>
      <tr style="background:#f9fafb;"><td style="padding:6px 12px;font-weight:bold;">Job Date</td><td style="padding:6px 12px;">${formattedDate}</td></tr>
      ${data.amount ? `<tr><td style="padding:6px 12px;font-weight:bold;">Amount</td><td style="padding:6px 12px;">$${data.amount}</td></tr>` : ''}
    </table>
    <h3 style="margin-top:20px;color:#1f2937;">Work Performed</h3>
    <p style="font-family:sans-serif;font-size:14px;line-height:1.6;white-space:pre-wrap;">${data.workPerformed}</p>
    <hr style="margin-top:24px;border:none;border-top:1px solid #e5e7eb;">
    <p style="color:#9ca3af;font-size:11px;">Automated notification from the Absolute Pest Services field logging system.</p>
  `;

  const text = `New Field Job Log Entry
Technician: ${data.employeeName}
Customer: ${data.customerName}
Site Location: ${data.siteLocation}
${data.siteAddress ? `Address: ${data.siteAddress}\n` : ''}Serviced Area: ${data.servicedArea}
Job Date: ${formattedDate}
${data.amount ? `Amount: $${data.amount}\n` : ''}
Work Performed:
${data.workPerformed}`;

  await Promise.all(
    NOTIFY_EMAILS.map((to) => sendOne({ to, subject, html, text }))
  );
}

// ---------------------------------------------------------------------------
// Reminder and review emails (ported from the legacy APS services)
// ---------------------------------------------------------------------------

export interface AppointmentReminderEmail {
  to: string;
  customerName: string;
  serviceType: string;
  appointmentDate: Date;
  address?: string | null;
  city?: string | null;
  reminderType: '24h' | 'same_day';
  unsubscribeUrl?: string | null;
}

/** Appointment reminder for an inspection or scheduled service. */
export async function sendAppointmentReminderEmail(
  data: AppointmentReminderEmail,
): Promise<{ success: boolean; error?: string }> {
  if (!process.env.SENDGRID_API_KEY) {
    return { success: false, error: 'Email service not configured' };
  }

  const when = formatAppointmentWhen(data.appointmentDate);
  const greeting =
    data.reminderType === '24h'
      ? 'This is a reminder that your appointment is tomorrow'
      : 'This is a reminder that your appointment is today';
  const place = [data.address, data.city].filter(Boolean).join(', ');
  const subject =
    data.reminderType === '24h'
      ? `Appointment Reminder — ${data.serviceType} Tomorrow`
      : `Today's Appointment — ${data.serviceType}`;

  const rows = [
    ['Service', data.serviceType],
    ['Date', when.date],
    ['Time', when.time],
    ...(place ? [['Address', place]] : []),
  ]
    .map(
      ([label, value], index) =>
        `<tr${index % 2 ? ' style="background:#f9fafb;"' : ''}>` +
        `<td style="padding:8px 12px;color:#6b7280;">${label}</td>` +
        `<td style="padding:8px 12px;font-weight:600;">${value}</td></tr>`,
    )
    .join('');

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#1f2937;">
      <h2 style="color:#1f2937;margin-bottom:8px;">Appointment Reminder</h2>
      <p style="font-size:14px;line-height:1.6;">Dear ${data.customerName},</p>
      <p style="font-size:14px;line-height:1.6;">${greeting}. Your appointment details:</p>
      <table style="border-collapse:collapse;width:100%;font-size:14px;margin:16px 0;">${rows}</table>
      <p style="font-size:14px;line-height:1.6;"><strong>Need to reschedule?</strong> Call us at <strong>(484) 643-2225</strong>.</p>
      <hr style="margin:24px 0;border:none;border-top:1px solid #e5e7eb;">
      <p style="font-size:12px;color:#9ca3af;line-height:1.6;">
        Absolute Pest Services · absolutepestservices.com
        ${data.unsubscribeUrl ? `<br><a href="${data.unsubscribeUrl}" style="color:#6b7280;">Unsubscribe from appointment reminders</a>` : ''}
      </p>
    </div>
  `;

  const text = `Appointment Reminder
Dear ${data.customerName},

${greeting}. Your appointment details:
Service: ${data.serviceType}
Date: ${when.date}
Time: ${when.time}
${place ? `Address: ${place}\n` : ''}
Need to reschedule? Call us at (484) 643-2225.
${data.unsubscribeUrl ? `\nTo unsubscribe from appointment reminders: ${data.unsubscribeUrl}\n` : ''}`;

  const sent = await sendOne({ to: data.to, subject, html, text });
  return sent ? { success: true } : { success: false, error: 'Email send failed' };
}

export interface ReviewRequestEmail {
  to: string;
  customerName: string;
  jobDate: Date;
  siteLocation?: string | null;
  serviceDescription?: string | null;
  googleReviewLink: string;
  facebookReviewLink?: string | null;
  customMessage?: string | null;
}

/** "How did we do?" review request for a completed job. */
export async function sendReviewRequestEmail(
  data: ReviewRequestEmail,
): Promise<{ success: boolean; error?: string }> {
  if (!process.env.SENDGRID_API_KEY) {
    return { success: false, error: 'Email service not configured' };
  }

  const jobDate = new Date(data.jobDate).toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'America/New_York',
  });
  const subject = 'How did we do? Leave us a quick Google review';

  const details = [
    ['Service Date', jobDate],
    ...(data.siteLocation ? [['Location', data.siteLocation]] : []),
    ...(data.serviceDescription ? [['Service', data.serviceDescription]] : []),
  ]
    .map(
      ([label, value]) =>
        `<tr><td style="padding:8px 12px;color:#6b7280;">${label}</td>` +
        `<td style="padding:8px 12px;font-weight:600;text-align:right;">${value}</td></tr>`,
    )
    .join('');

  const html = `
    <div style="font-family:-apple-system,BlinkMacSystemFont,sans-serif;max-width:600px;margin:0 auto;padding:24px;color:#1f2937;">
      <h2 style="color:#1f2937;margin-bottom:8px;">How did we do?</h2>
      <p style="font-size:14px;line-height:1.6;">Dear ${data.customerName},</p>
      <p style="font-size:14px;line-height:1.6;">
        Thank you for choosing Absolute Pest Services. We'd love to hear about your recent service.
      </p>
      <table style="border-collapse:collapse;width:100%;font-size:14px;margin:16px 0;background:#f9fafb;">${details}</table>
      ${data.customMessage ? `<p style="font-size:14px;line-height:1.6;font-style:italic;">"${data.customMessage}"</p>` : ''}
      <div style="text-align:center;margin:28px 0;">
        <a href="${data.googleReviewLink}" style="display:inline-block;padding:12px 28px;background:#eab308;color:#111827;text-decoration:none;border-radius:8px;font-weight:600;font-size:14px;">Leave a Google Review</a>
      </div>
      ${data.facebookReviewLink ? `<p style="text-align:center;font-size:13px;"><a href="${data.facebookReviewLink}" style="color:#16a34a;">Review us on Facebook</a></p>` : ''}
      <hr style="margin:24px 0;border:none;border-top:1px solid #e5e7eb;">
      <p style="font-size:12px;color:#9ca3af;line-height:1.6;">Absolute Pest Services · absolutepestservices.com</p>
    </div>
  `;

  const text = `How did we do?
Dear ${data.customerName},

Thank you for choosing Absolute Pest Services. We'd love to hear about your recent service.
Service Date: ${jobDate}
${data.siteLocation ? `Location: ${data.siteLocation}\n` : ''}${data.serviceDescription ? `Service: ${data.serviceDescription}\n` : ''}
${data.customMessage ? `"${data.customMessage}"\n\n` : ''}Leave a Google review: ${data.googleReviewLink}
${data.facebookReviewLink ? `Review us on Facebook: ${data.facebookReviewLink}\n` : ''}`;

  const sent = await sendOne({ to: data.to, subject, html, text });
  return sent ? { success: true } : { success: false, error: 'Email send failed' };
}
