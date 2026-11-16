import { sql } from './db';
import type { InvoicePdfData } from './invoice-pdf';

interface InvoiceRow {
  id: number;
  invoice_number: string;
  status: string;
  issue_date: string | Date;
  due_date: string | Date;
  subtotal: string;
  tax_total: string | null;
  total: string;
  notes: string | null;
  payment_method: string | null;
  payment_amount: string | null;
  payment_note: string | null;
  client_name: string | null;
  client_email: string | null;
  client_phone: string | null;
  client_address: string | null;
  client_property_type: string | null;
}

interface InvoiceLineItemRow {
  description: string;
  quantity: string;
  unit_rate: string;
  tax_rate: string | null;
  line_total: string | null;
  line_tax: string | null;
  service_date: string | null;
  technician_name: string | null;
  service_type: string | null;
  service_address: string | null;
  serviced_area: string | null;
  materials: unknown;
}

function toPdfData(row: InvoiceRow, items: InvoiceLineItemRow[]): InvoicePdfData {
  return {
    invoiceNumber: row.invoice_number,
    status: row.status,
    issueDate: row.issue_date,
    dueDate: row.due_date,
    subtotal: row.subtotal,
    taxTotal: row.tax_total ?? '0',
    total: row.total,
    notes: row.notes,
    paymentMethod: row.payment_method,
    paymentAmount: row.payment_amount,
    paymentNote: row.payment_note,
    client: {
      name: row.client_name || '—',
      email: row.client_email,
      phone: row.client_phone,
      address: row.client_address,
      propertyType: row.client_property_type,
    },
    lineItems: items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      unitRate: item.unit_rate,
      taxRate: item.tax_rate,
      lineTotal: item.line_total,
      lineTax: item.line_tax,
      serviceDate: item.service_date,
      technicianName: item.technician_name,
      serviceType: item.service_type,
      serviceAddress: item.service_address,
      servicedArea: item.serviced_area,
      materials: item.materials,
    })),
  };
}

async function loadLineItems(invoiceId: number): Promise<InvoiceLineItemRow[]> {
  return (await sql`
    SELECT * FROM invoice_line_items
    WHERE invoice_id = ${invoiceId}
    ORDER BY sort_order ASC
  `) as unknown as InvoiceLineItemRow[];
}

/** Loads everything the PDF needs for an admin-requested invoice. */
export async function loadInvoicePdfData(invoiceId: number): Promise<InvoicePdfData | null> {
  const rows = (await sql`
    SELECT i.id, i.invoice_number, i.status, i.issue_date, i.due_date,
           i.subtotal, i.tax_total, i.total, i.notes,
           i.payment_method, i.payment_amount, i.payment_note,
           c.name AS client_name, c.email AS client_email,
           c.phone AS client_phone, c.address AS client_address,
           c.property_type AS client_property_type
    FROM invoices i
    JOIN clients c ON c.id = i.client_id
    WHERE i.id = ${invoiceId}
    LIMIT 1
  `) as InvoiceRow[];

  if (rows.length === 0) return null;
  return toPdfData(rows[0], await loadLineItems(rows[0].id));
}

/** Loads everything the PDF needs for a customer link (unguessable view token). */
export async function loadInvoicePdfDataByToken(token: string): Promise<InvoicePdfData | null> {
  const rows = (await sql`
    SELECT i.id, i.invoice_number, i.status, i.issue_date, i.due_date,
           i.subtotal, i.tax_total, i.total, i.notes,
           i.payment_method, i.payment_amount, i.payment_note,
           c.name AS client_name, c.email AS client_email,
           c.phone AS client_phone, c.address AS client_address,
           c.property_type AS client_property_type
    FROM invoices i
    JOIN clients c ON c.id = i.client_id
    WHERE i.view_token = ${token}
    LIMIT 1
  `) as InvoiceRow[];

  if (rows.length === 0) return null;
  return toPdfData(rows[0], await loadLineItems(rows[0].id));
}
