import { sql } from '@/lib/db';
import type { PortalAccount } from '@/lib/portal-auth';
import {
  invoiceBalance,
  isPortalVisibleInvoice,
  sortInvoicesForPortal,
  type InvoiceBalance,
} from '@/lib/portal-requests';

/**
 * Database reads for the customer portal (STE-540 P7).
 *
 * Every query is scoped by the signed-in account's client id (and, for the
 * request tables, its user id). Nothing in this module accepts a client id from
 * the request, so a customer cannot ask for another customer's records.
 */

export interface PortalAppointment {
  id: number;
  source: 'inspection' | 'service';
  serviceType: string;
  address: string;
  city: string;
  date: string | null;
  time: string | null;
  status: string;
  urgency: string | null;
  description: string | null;
  createdAt: string;
  estimatedCost: string | null;
  finalCost: string | null;
}

interface InspectionRow {
  id: number;
  service_type: string;
  address: string;
  city: string;
  preferred_date: string | null;
  preferred_time: string | null;
  status: string;
  urgency: string | null;
  message: string | null;
  created_at: string;
}

interface ServiceRow {
  id: number;
  service_type: string;
  address: string;
  city: string;
  requested_date: string | null;
  status: string;
  priority: string | null;
  description: string | null;
  created_at: string;
  estimated_cost: string | null;
  final_cost: string | null;
}

export async function loadAppointments(account: PortalAccount): Promise<PortalAppointment[]> {
  const inspections = (await sql`
    SELECT id, service_type, address, city, preferred_date, preferred_time,
           status, urgency, message, created_at
    FROM inspection_schedules
    WHERE user_id = ${account.userId} OR client_id = ${account.clientId}
    ORDER BY preferred_date DESC
  `) as unknown as InspectionRow[];

  const services = (await sql`
    SELECT id, service_type, address, city,
           COALESCE(scheduled_date, created_at) AS requested_date,
           status, priority, description, created_at, estimated_cost, final_cost
    FROM service_requests
    WHERE user_id = ${account.userId} OR client_id = ${account.clientId}
    ORDER BY COALESCE(scheduled_date, created_at) DESC
  `) as unknown as ServiceRow[];

  const appointments: PortalAppointment[] = [
    ...(inspections ?? []).map((row) => ({
      id: row.id,
      source: 'inspection' as const,
      serviceType: row.service_type,
      address: row.address,
      city: row.city,
      date: row.preferred_date,
      time: row.preferred_time,
      status: row.status,
      urgency: row.urgency,
      description: row.message,
      createdAt: row.created_at,
      estimatedCost: null,
      finalCost: null,
    })),
    ...(services ?? []).map((row) => ({
      id: row.id,
      source: 'service' as const,
      serviceType: row.service_type,
      address: row.address,
      city: row.city,
      date: row.requested_date,
      time: null,
      status: row.status,
      urgency: row.priority,
      description: row.description,
      createdAt: row.created_at,
      estimatedCost: row.estimated_cost,
      finalCost: row.final_cost,
    })),
  ];

  return appointments.sort((a, b) => {
    const left = a.date ? new Date(a.date).getTime() : 0;
    const right = b.date ? new Date(b.date).getTime() : 0;
    return right - left;
  });
}

export interface PortalSummary extends InvoiceBalance {
  upcomingCount: number;
  completedThisYearCount: number;
  openRequestsCount: number;
}

export async function loadSummary(account: PortalAccount): Promise<PortalSummary> {
  const rows = (await sql`
    SELECT
      (SELECT COUNT(*) FROM inspection_schedules
        WHERE (user_id = ${account.userId} OR client_id = ${account.clientId})
          AND status IN ('pending', 'scheduled')) AS upcoming_inspections,
      (SELECT COUNT(*) FROM service_requests
        WHERE (user_id = ${account.userId} OR client_id = ${account.clientId})
          AND status IN ('pending', 'scheduled', 'in-progress')) AS upcoming_services,
      (SELECT COUNT(*) FROM inspection_schedules
        WHERE (user_id = ${account.userId} OR client_id = ${account.clientId})
          AND status = 'completed' AND created_at >= date_trunc('year', NOW())) AS completed_inspections,
      (SELECT COUNT(*) FROM service_requests
        WHERE (user_id = ${account.userId} OR client_id = ${account.clientId})
          AND status = 'completed' AND completed_date >= date_trunc('year', NOW())) AS completed_services,
      (SELECT COUNT(*) FROM service_requests
        WHERE (user_id = ${account.userId} OR client_id = ${account.clientId})
          AND status = 'pending') AS open_requests
  `) as unknown as {
    upcoming_inspections: string | number;
    upcoming_services: string | number;
    completed_inspections: string | number;
    completed_services: string | number;
    open_requests: string | number;
  }[];

  const row = rows?.[0];
  const count = (value: string | number | undefined): number => {
    const parsed = Number.parseInt(String(value ?? 0), 10);
    return Number.isFinite(parsed) ? parsed : 0;
  };

  const invoices = await loadInvoices(account);
  const balance = invoiceBalance(invoices);

  return {
    upcomingCount: count(row?.upcoming_inspections) + count(row?.upcoming_services),
    completedThisYearCount: count(row?.completed_inspections) + count(row?.completed_services),
    openRequestsCount: count(row?.open_requests),
    ...balance,
  };
}

export interface PortalInvoice {
  id: number;
  invoiceNumber: string;
  status: string;
  issueDate: string;
  dueDate: string;
  subtotal: string;
  taxTotal: string;
  total: string;
  notes: string | null;
  pdfUrl: string | null;
  sentAt: string | null;
  paidAt: string | null;
  paymentMethod: string | null;
}

export async function loadInvoices(account: PortalAccount): Promise<PortalInvoice[]> {
  const rows = (await sql`
    SELECT id, invoice_number, status, issue_date, due_date, subtotal,
           tax_total, total, notes, pdf_url, sent_at, paid_at, payment_method
    FROM invoices
    WHERE client_id = ${account.clientId}
    ORDER BY due_date ASC
  `) as unknown as {
    id: number;
    invoice_number: string;
    status: string;
    issue_date: string;
    due_date: string;
    subtotal: string;
    tax_total: string;
    total: string;
    notes: string | null;
    pdf_url: string | null;
    sent_at: string | null;
    paid_at: string | null;
    payment_method: string | null;
  }[];

  const visible = (rows ?? [])
    .filter((row) => isPortalVisibleInvoice(row.status))
    .map((row) => ({
      id: row.id,
      invoiceNumber: row.invoice_number,
      status: row.status,
      issueDate: row.issue_date,
      dueDate: row.due_date,
      subtotal: row.subtotal,
      taxTotal: row.tax_total,
      total: row.total,
      notes: row.notes,
      pdfUrl: row.pdf_url,
      sentAt: row.sent_at,
      paidAt: row.paid_at,
      paymentMethod: row.payment_method,
    }));

  return sortInvoicesForPortal(visible) as PortalInvoice[];
}

export interface PortalInvoiceLineItem {
  id: number;
  description: string;
  quantity: string;
  unitRate: string;
  lineTotal: string;
  lineTax: string;
  serviceDate: string | null;
  serviceType: string | null;
  serviceAddress: string | null;
}

export interface PortalInvoiceDetail {
  invoice: PortalInvoice;
  lineItems: PortalInvoiceLineItem[];
}

/**
 * Loads one invoice that belongs to the signed-in customer.
 * A `sent` invoice becomes `viewed` on first open, with an audit row; the
 * update is conditional so two tabs cannot write two log lines.
 */
export async function loadInvoice(
  account: PortalAccount,
  invoiceId: number,
): Promise<PortalInvoiceDetail | null> {
  const rows = (await sql`
    SELECT id, invoice_number, status, issue_date, due_date, subtotal,
           tax_total, total, notes, pdf_url, sent_at, paid_at, payment_method
    FROM invoices
    WHERE id = ${invoiceId} AND client_id = ${account.clientId}
    LIMIT 1
  `) as unknown as {
    id: number;
    invoice_number: string;
    status: string;
    issue_date: string;
    due_date: string;
    subtotal: string;
    tax_total: string;
    total: string;
    notes: string | null;
    pdf_url: string | null;
    sent_at: string | null;
    paid_at: string | null;
    payment_method: string | null;
  }[];

  const row = rows?.[0];
  if (!row) return null;
  if (!isPortalVisibleInvoice(row.status)) return null;

  let current = row;
  if (row.status === 'sent') {
    const updated = (await sql`
      UPDATE invoices
      SET status = 'viewed',
          viewed_at = COALESCE(viewed_at, NOW()),
          updated_at = NOW()
      WHERE id = ${invoiceId} AND client_id = ${account.clientId} AND status = 'sent'
      RETURNING id, invoice_number, status, issue_date, due_date, subtotal,
                tax_total, total, notes, pdf_url, sent_at, paid_at, payment_method
    `) as unknown as typeof rows;

    if (updated?.[0]) {
      current = updated[0];
      await sql`
        INSERT INTO invoice_status_logs (invoice_id, from_status, to_status, actor, note)
        VALUES (${invoiceId}, 'sent', 'viewed', 'customer', 'Customer opened the invoice in the portal')
      `;
    }
  }

  const lineItems = (await sql`
    SELECT id, description, quantity, unit_rate, line_total, line_tax,
           service_date, service_type, service_address
    FROM invoice_line_items
    WHERE invoice_id = ${invoiceId}
    ORDER BY sort_order ASC, id ASC
  `) as unknown as {
    id: number;
    description: string;
    quantity: string;
    unit_rate: string;
    line_total: string;
    line_tax: string;
    service_date: string | null;
    service_type: string | null;
    service_address: string | null;
  }[];

  return {
    invoice: {
      id: current.id,
      invoiceNumber: current.invoice_number,
      status: current.status,
      issueDate: current.issue_date,
      dueDate: current.due_date,
      subtotal: current.subtotal,
      taxTotal: current.tax_total,
      total: current.total,
      notes: current.notes,
      pdfUrl: current.pdf_url,
      sentAt: current.sent_at,
      paidAt: current.paid_at,
      paymentMethod: current.payment_method,
    },
    lineItems: (lineItems ?? []).map((item) => ({
      id: item.id,
      description: item.description,
      quantity: item.quantity,
      unitRate: item.unit_rate,
      lineTotal: item.line_total,
      lineTax: item.line_tax,
      serviceDate: item.service_date,
      serviceType: item.service_type,
      serviceAddress: item.service_address,
    })),
  };
}

export interface PortalProfile {
  id: number;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  address: string | null;
}

export async function loadProfile(account: PortalAccount): Promise<PortalProfile | null> {
  const rows = (await sql`
    SELECT id, email, first_name, last_name, phone, address
    FROM users
    WHERE id = ${account.userId}
    LIMIT 1
  `) as unknown as {
    id: number;
    email: string;
    first_name: string;
    last_name: string;
    phone: string | null;
    address: string | null;
  }[];

  const row = rows?.[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    address: row.address,
  };
}

export async function updateProfile(
  account: PortalAccount,
  values: { firstName: string; lastName: string; phone: string | null; address: string | null },
): Promise<PortalProfile | null> {
  const rows = (await sql`
    UPDATE users
    SET first_name = ${values.firstName},
        last_name = ${values.lastName},
        phone = ${values.phone},
        address = ${values.address}
    WHERE id = ${account.userId}
    RETURNING id, email, first_name, last_name, phone, address
  `) as unknown as {
    id: number;
    email: string;
    first_name: string;
    last_name: string;
    phone: string | null;
    address: string | null;
  }[];

  const row = rows?.[0];
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    firstName: row.first_name,
    lastName: row.last_name,
    phone: row.phone,
    address: row.address,
  };
}

/** Open requests used for the duplicate warning before insert. */
export async function loadOpenServiceRequests(
  account: PortalAccount,
): Promise<{ serviceType: string; address: string; status: string }[]> {
  const rows = (await sql`
    SELECT service_type, address, status
    FROM service_requests
    WHERE (user_id = ${account.userId} OR client_id = ${account.clientId})
      AND status IN ('pending', 'scheduled')
  `) as unknown as { service_type: string; address: string; status: string }[];

  return (rows ?? []).map((row) => ({
    serviceType: row.service_type,
    address: row.address,
    status: row.status,
  }));
}

export interface PortalServiceRequest {
  id: number;
  serviceType: string;
  description: string;
  address: string;
  city: string;
  priority: string;
  status: string;
  scheduledDate: string | null;
  completedDate: string | null;
  estimatedCost: string | null;
  finalCost: string | null;
  technicianNotes: string | null;
  createdAt: string;
}

export async function loadServiceRequests(
  account: PortalAccount,
): Promise<PortalServiceRequest[]> {
  const rows = (await sql`
    SELECT id, service_type, description, address, city, priority, status,
           scheduled_date, completed_date, estimated_cost, final_cost,
           technician_notes, created_at
    FROM service_requests
    WHERE user_id = ${account.userId} OR client_id = ${account.clientId}
    ORDER BY created_at DESC
  `) as unknown as {
    id: number;
    service_type: string;
    description: string;
    address: string;
    city: string;
    priority: string;
    status: string;
    scheduled_date: string | null;
    completed_date: string | null;
    estimated_cost: string | null;
    final_cost: string | null;
    technician_notes: string | null;
    created_at: string;
  }[];

  return (rows ?? []).map((row) => ({
    id: row.id,
    serviceType: row.service_type,
    description: row.description,
    address: row.address,
    city: row.city,
    priority: row.priority,
    status: row.status,
    scheduledDate: row.scheduled_date,
    completedDate: row.completed_date,
    estimatedCost: row.estimated_cost,
    finalCost: row.final_cost,
    technicianNotes: row.technician_notes,
    createdAt: row.created_at,
  }));
}
