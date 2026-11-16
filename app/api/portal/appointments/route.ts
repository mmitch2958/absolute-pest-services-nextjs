import { NextRequest, NextResponse } from 'next/server';
import { requirePortalAccount } from '@/lib/portal-auth';
import { loadAppointments } from '@/lib/portal-data';
import {
  appointmentDateValue,
  validateAppointmentInput,
} from '@/lib/portal-requests';
import { sql } from '@/lib/db';
import { sendContactFormNotification } from '@/lib/email';

export async function GET() {
  const account = await requirePortalAccount();
  if (account instanceof NextResponse) return account;

  try {
    const appointments = await loadAppointments(account);
    return NextResponse.json(
      { appointments },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[portal/appointments] GET error:', err);
    return NextResponse.json({ error: 'Could not load your appointments.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const account = await requirePortalAccount();
  if (account instanceof NextResponse) return account;

  try {
    const parsed = validateAppointmentInput(await request.json().catch(() => null));
    if (!parsed.ok) {
      return NextResponse.json(
        { error: parsed.error, ...(parsed.field ? { field: parsed.field } : {}) },
        { status: 400 },
      );
    }

    const input = parsed.value;
    const preferredDate = appointmentDateValue(input.preferredDate);

    const rows = (await sql`
      INSERT INTO inspection_schedules (
        user_id, client_id, first_name, last_name, phone, email,
        address, city, service_type, preferred_date, preferred_time,
        urgency, message, status, created_at
      ) VALUES (
        ${account.userId},
        ${account.clientId},
        ${account.firstName},
        ${account.lastName},
        ${account.phone ?? account.clientPhone ?? ''},
        ${account.email},
        ${input.address},
        ${input.city},
        ${input.serviceType},
        ${preferredDate.toISOString()},
        ${input.preferredTime},
        ${input.urgency},
        ${input.message},
        'pending',
        NOW()
      )
      RETURNING id, service_type, address, city, preferred_date, preferred_time,
                urgency, status, message, created_at
    `) as unknown as {
      id: number;
      service_type: string;
      address: string;
      city: string;
      preferred_date: string;
      preferred_time: string;
      urgency: string;
      status: string;
      message: string | null;
      created_at: string;
    }[];

    const appointment = rows?.[0];

    sendContactFormNotification({
      name: `${account.firstName} ${account.lastName}`,
      email: account.email,
      phone: account.phone ?? account.clientPhone ?? '',
      service: input.serviceType,
      address: `${input.address}, ${input.city}`,
      message: [
        'Portal appointment request',
        `Preferred: ${input.preferredDate} ${input.preferredTime}`,
        `Urgency: ${input.urgency}`,
        input.message,
      ]
        .filter(Boolean)
        .join('\n'),
    }).catch((err) => console.error('[portal/appointments] Office email failed:', err));

    return NextResponse.json(
      { success: true, appointment },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[portal/appointments] POST error:', err);
    return NextResponse.json({ error: 'Could not submit the appointment request.' }, { status: 500 });
  }
}
