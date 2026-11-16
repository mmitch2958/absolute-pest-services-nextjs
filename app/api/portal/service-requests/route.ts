import { NextRequest, NextResponse } from 'next/server';
import { requirePortalAccount } from '@/lib/portal-auth';
import {
  loadOpenServiceRequests,
  loadServiceRequests,
} from '@/lib/portal-data';
import {
  hasOpenDuplicateRequest,
  validateServiceRequestInput,
} from '@/lib/portal-requests';
import { sql } from '@/lib/db';
import { sendContactFormNotification } from '@/lib/email';

export async function GET() {
  const account = await requirePortalAccount();
  if (account instanceof NextResponse) return account;

  try {
    const serviceRequests = await loadServiceRequests(account);
    return NextResponse.json(
      { serviceRequests },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[portal/service-requests] GET error:', err);
    return NextResponse.json({ error: 'Could not load your service requests.' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const account = await requirePortalAccount();
  if (account instanceof NextResponse) return account;

  try {
    const parsed = validateServiceRequestInput(await request.json().catch(() => null));
    if (!parsed.ok) {
      return NextResponse.json(
        { error: parsed.error, ...(parsed.field ? { field: parsed.field } : {}) },
        { status: 400 },
      );
    }

    const input = parsed.value;
    const openRequests = await loadOpenServiceRequests(account);
    const duplicateWarning = hasOpenDuplicateRequest(openRequests, input);

    const rows = (await sql`
      INSERT INTO service_requests (
        user_id, client_id, first_name, last_name, service_type, description,
        address, city, priority, status, created_at, updated_at
      ) VALUES (
        ${account.userId},
        ${account.clientId},
        ${account.firstName},
        ${account.lastName},
        ${input.serviceType},
        ${input.description},
        ${input.address},
        ${input.city},
        ${input.priority},
        'pending',
        NOW(),
        NOW()
      )
      RETURNING id, service_type, description, address, city, priority, status, created_at
    `) as unknown as {
      id: number;
      service_type: string;
      description: string;
      address: string;
      city: string;
      priority: string;
      status: string;
      created_at: string;
    }[];

    const serviceRequest = rows?.[0];

    // The office queue reads contact_submissions. Mirror the request there so a
    // customer request is not invisible until payroll reporting is rebuilt.
    // The service_requests row above remains the linked, customer-scoped copy.
    try {
      await sql`
        INSERT INTO contact_submissions (
          first_name, last_name, phone, email, city, service_type, message
        ) VALUES (
          ${account.firstName},
          ${account.lastName},
          ${account.phone ?? account.clientPhone ?? ''},
          ${account.email},
          ${input.city},
          ${input.serviceType},
          ${`Portal request #${serviceRequest?.id ?? 'new'} — ${input.description}`}
        )
      `;
    } catch (mirrorError) {
      console.error('[portal/service-requests] Office queue mirror failed:', mirrorError);
    }

    sendContactFormNotification({
      name: `${account.firstName} ${account.lastName}`,
      email: account.email,
      phone: account.phone ?? account.clientPhone ?? '',
      service: input.serviceType,
      address: `${input.address}, ${input.city}`,
      message: `Portal service request\nPriority: ${input.priority}\n\n${input.description}`,
    }).catch((err) => console.error('[portal/service-requests] Office email failed:', err));

    return NextResponse.json(
      { success: true, serviceRequest, duplicateWarning },
      { status: 201, headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[portal/service-requests] POST error:', err);
    return NextResponse.json({ error: 'Could not submit the service request.' }, { status: 500 });
  }
}
