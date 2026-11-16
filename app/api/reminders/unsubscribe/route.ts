import { NextRequest, NextResponse } from 'next/server';
import { sql } from '@/lib/db';
import { unsubscribeSecret, verifyUnsubscribeToken } from '@/lib/unsubscribe-token';

/**
 * Public unsubscribe endpoint for appointment-reminder emails.
 *
 * The token is signed (see src/lib/unsubscribe-token.ts), so the link works
 * without pre-creating a database row and cannot be used to unsubscribe an
 * address the caller was not sent.
 */
export async function GET(request: NextRequest) {
  const token = request.nextUrl.searchParams.get('token') ?? '';
  const secret = unsubscribeSecret();
  const email = secret ? verifyUnsubscribeToken(token, secret) : null;

  if (!token) {
    return new NextResponse(errorPage('This unsubscribe link is missing its code.'), {
      status: 400,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }
  if (!email) {
    return new NextResponse(errorPage('This unsubscribe link is invalid or has expired.'), {
      status: 404,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  }

  try {
    const existing = (await sql`
      SELECT id FROM reminder_opt_outs
      WHERE lower(email) = ${email}
        AND opt_out_type IN ('email', 'all')
      LIMIT 1
    `) as { id: number }[];

    if (existing.length === 0) {
      await sql`
        INSERT INTO reminder_opt_outs (email, phone, token, opt_out_type, opted_out_at)
        VALUES (${email}, NULL, ${crypto.randomUUID()}, 'email', NOW())
      `;
    }

    return new NextResponse(successPage(email), {
      status: 200,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
  } catch (err) {
    console.error('[reminders] unsubscribe failed:', err);
    return new NextResponse(
      errorPage('We could not process the request just now. Please call us at (484) 643-2225.'),
      { status: 500, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
  }
}

function page(body: string): string {
  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Appointment Reminders — Absolute Pest Services</title>
  </head>
  <body style="margin:0;background:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,sans-serif;color:#1f2937;">
    <div style="max-width:520px;margin:12vh auto;background:#fff;border-radius:10px;padding:36px;box-shadow:0 1px 3px rgba(0,0,0,.1);text-align:center;">
      ${body}
      <p style="margin-top:28px;"><a href="https://absolutepestservices.com" style="color:#16a34a;font-weight:600;text-decoration:none;">Return to absolutepestservices.com</a></p>
    </div>
  </body>
</html>`;
}

function successPage(email: string): string {
  return page(`
    <h1 style="font-size:22px;margin:0 0 12px;">You're unsubscribed</h1>
    <p style="line-height:1.6;color:#4b5563;">Appointment reminder emails will no longer be sent to <strong>${escapeHtml(email)}</strong>.</p>
    <p style="line-height:1.6;color:#4b5563;">You will still receive email about scheduled work and invoices.</p>
  `);
}

function errorPage(message: string): string {
  return page(`
    <h1 style="font-size:22px;margin:0 0 12px;">Unsubscribe</h1>
    <p style="line-height:1.6;color:#4b5563;">${escapeHtml(message)}</p>
  `);
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
