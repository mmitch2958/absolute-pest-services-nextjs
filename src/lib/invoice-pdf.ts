/**
 * Server-side invoice PDF, written without a PDF dependency.
 *
 * The legacy app used `jspdf` + `jspdf-autotable` in the browser. APS has no
 * PDF library and its lockfile cannot be regenerated on the build host, so
 * this module emits a small, valid PDF 1.4 file using only the built-in
 * Helvetica fonts. It is deterministic, runs on the server, and is covered by
 * `scripts/invoice-pdf.test.ts` (structure, xref offsets, escaping, paging).
 */
import { BUSINESS_EMAIL, BUSINESS_NAME, PRIMARY_PHONE_DISPLAY, SITE_URL } from './business-profile';

export interface InvoicePdfLineItem {
  description: string;
  quantity: string | number;
  unitRate: string | number;
  taxRate?: string | number | null;
  lineTotal?: string | number | null;
  lineTax?: string | number | null;
  serviceDate?: string | null;
  technicianName?: string | null;
  serviceType?: string | null;
  serviceAddress?: string | null;
  servicedArea?: string | null;
  materials?: unknown;
}

export interface InvoicePdfClient {
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  propertyType?: string | null;
}

export interface InvoicePdfData {
  invoiceNumber: string;
  status: string;
  issueDate: string | Date;
  dueDate: string | Date;
  subtotal: string | number;
  taxTotal?: string | number | null;
  total: string | number;
  notes?: string | null;
  paymentMethod?: string | null;
  paymentAmount?: string | number | null;
  paymentNote?: string | null;
  client?: InvoicePdfClient | null;
  lineItems: InvoicePdfLineItem[];
}

const PAGE_WIDTH = 612; // US Letter, points
const PAGE_HEIGHT = 792;
const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const FOOTER_RESERVE = 96;

const INK = { r: 0.12, g: 0.16, b: 0.22 };
const MUTED = { r: 0.42, g: 0.45, b: 0.5 };
const NAVY = { r: 0.118, g: 0.227, b: 0.541 };
const RULE = { r: 0.88, g: 0.89, b: 0.91 };
const WHITE = { r: 1, g: 1, b: 1 };

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

// ---------------------------------------------------------------------------
// Text measurement (Helvetica widths, in 1/1000 em, from the standard AFM)
// ---------------------------------------------------------------------------

const HELVETICA_WIDTHS: Record<string, number> = {
  ' ': 278, '!': 278, '"': 355, '#': 556, $: 556, '%': 889, '&': 667, "'": 191,
  '(': 333, ')': 333, '*': 389, '+': 584, ',': 278, '-': 333, '.': 278, '/': 278,
  '0': 556, '1': 556, '2': 556, '3': 556, '4': 556, '5': 556, '6': 556, '7': 556, '8': 556, '9': 556,
  ':': 278, ';': 278, '<': 584, '=': 584, '>': 584, '?': 556, '@': 1015,
  A: 667, B: 667, C: 722, D: 722, E: 667, F: 611, G: 778, H: 722,
  I: 278, J: 500, K: 667, L: 556, M: 833, N: 722, O: 778, P: 667,
  Q: 778, R: 722, S: 667, T: 611, U: 722, V: 667, W: 944, X: 667,
  Y: 667, Z: 611,
  '[': 278, '\\': 278, ']': 278, '^': 469, _: 556, '`': 333,
  a: 556, b: 556, c: 500, d: 556, e: 556, f: 278, g: 556, h: 556,
  i: 222, j: 222, k: 500, l: 222, m: 833, n: 556, o: 556, p: 556,
  q: 556, r: 333, s: 500, t: 278, u: 556, v: 500, w: 722, x: 500,
  y: 500, z: 500,
  '{': 334, '|': 260, '}': 334, '~': 584,
};

/** Width of one line of text, in points, for the built-in Helvetica faces. */
export function measureText(text: string, size: number, bold = false): number {
  let width = 0;
  for (const ch of text) {
    width += HELVETICA_WIDTHS[ch] ?? 556;
  }
  // Bold Helvetica is slightly wider; 5% keeps wrapped lines clear of the edge.
  return (width / 1000) * size * (bold ? 1.05 : 1);
}

/**
 * Greedy word wrap. Long unbroken tokens are split by character so a URL or a
 * long product name can never overflow its column.
 */
export function wrapText(text: string, maxWidth: number, size: number, bold = false): string[] {
  const clean = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (clean === '') return [];

  const lines: string[] = [];
  let line = '';

  const pushLine = () => {
    if (line !== '') {
      lines.push(line);
      line = '';
    }
  };

  for (const word of clean.split(' ')) {
    if (word === '') continue;
    const candidate = line === '' ? word : `${line} ${word}`;
    if (measureText(candidate, size, bold) <= maxWidth) {
      line = candidate;
      continue;
    }
    if (line !== '') {
      pushLine();
      if (measureText(word, size, bold) <= maxWidth) {
        line = word;
        continue;
      }
    }
    // Break an oversized single word.
    let piece = '';
    for (const ch of word) {
      if (piece !== '' && measureText(piece + ch, size, bold) > maxWidth) {
        lines.push(piece);
        piece = ch;
      } else {
        piece += ch;
      }
    }
    line = piece;
  }
  pushLine();
  return lines;
}

// ---------------------------------------------------------------------------
// Value formatting
// ---------------------------------------------------------------------------

export function formatMoney(value: string | number | null | undefined): string {
  const n = typeof value === 'number' ? value : Number(String(value ?? '').replace(/[^0-9.-]/g, ''));
  return `$${(Number.isFinite(n) ? n : 0).toFixed(2)}`;
}

/** Renders the calendar date exactly as stored, without a time-zone shift. */
export function formatPdfDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const raw = value instanceof Date ? value.toISOString() : String(value);
  const match = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '—';
  const month = MONTHS[Number(match[2]) - 1];
  if (!month) return '—';
  return `${month} ${Number(match[3])}, ${match[1]}`;
}

interface MaterialsShape {
  type?: string;
  productName?: string;
  volume?: string | number | null;
  unit?: string | null;
  items?: Array<{ name?: string | null; quantity?: string | number | null }>;
}

function formatMaterials(materials: unknown): string {
  if (!materials || typeof materials !== 'object') return '';
  const m = materials as MaterialsShape;
  if (m.type === 'product' && m.productName) {
    const volume = m.volume !== '' && m.volume !== undefined && m.volume !== null
      ? ` - ${m.volume} ${m.unit || 'oz'}`
      : '';
    return `Product: ${m.productName}${volume}`;
  }
  if (m.type === 'supplies' && Array.isArray(m.items) && m.items.length > 0) {
    const items = m.items
      .map((i) => `${i?.name ?? ''}${i?.quantity !== '' && i?.quantity !== undefined && i?.quantity !== null ? ` (x${i.quantity})` : ''}`)
      .join(', ');
    return `Supplies: ${items}`;
  }
  return '';
}

/** Printable filename for the Content-Disposition header. */
export function invoicePdfFileName(invoiceNumber: string): string {
  const safe = String(invoiceNumber ?? '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return `${safe || 'invoice'}.pdf`;
}

// ---------------------------------------------------------------------------
// PDF writer
// ---------------------------------------------------------------------------

/** Maps characters the PDF WinAnsi text cannot represent and typographic quotes. */
function sanitizeText(text: string): string {
  return String(text ?? '')
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[\u2022\u00B7]/g, '-')
    .replace(/\t/g, ' ')
    .replace(/[^\x20-\x7E]/g, '?');
}

function escapePdfText(text: string): string {
  return sanitizeText(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function num(value: number): string {
  const rounded = Math.round(value * 100) / 100;
  return Object.is(rounded, -0) ? '0' : String(rounded);
}

class PdfWriter {
  private pages: string[][] = [];
  private current: string[] = [];
  /** Distance from the top edge to the next baseline. */
  cursor = MARGIN;

  beginPage(): void {
    if (this.current.length > 0) this.pages.push(this.current);
    this.current = [];
    this.cursor = MARGIN;
  }

  get pageCount(): number {
    return this.pages.length + (this.current.length > 0 ? 1 : 0);
  }

  text(
    text: string,
    x: number,
    yTop: number,
    opts: { size?: number; bold?: boolean; color?: { r: number; g: number; b: number } } = {},
  ): void {
    const size = opts.size ?? 9;
    const font = opts.bold ? 'F2' : 'F1';
    const color = opts.color ?? INK;
    const py = PAGE_HEIGHT - yTop;
    this.current.push(
      `${num(color.r)} ${num(color.g)} ${num(color.b)} rg`,
      `BT /${font} ${num(size)} Tf 1 0 0 1 ${num(x)} ${num(py)} Tm (${escapePdfText(text)}) Tj ET`,
    );
  }

  rightText(text: string, rightX: number, yTop: number, opts: Parameters<PdfWriter['text']>[3] = {}): void {
    const size = opts.size ?? 9;
    const width = measureText(sanitizeText(text), size, opts.bold ?? false);
    this.text(text, rightX - width, yTop, opts);
  }

  fillRect(x: number, yTop: number, width: number, height: number, color: { r: number; g: number; b: number }): void {
    const py = PAGE_HEIGHT - yTop - height;
    this.current.push(`${num(color.r)} ${num(color.g)} ${num(color.b)} rg ${num(x)} ${num(py)} ${num(width)} ${num(height)} re f`);
  }

  line(x1: number, yTop1: number, x2: number, yTop2: number, color = RULE, width = 0.6): void {
    this.current.push(
      `${num(color.r)} ${num(color.g)} ${num(color.b)} RG ${num(width)} w`,
      `${num(x1)} ${num(PAGE_HEIGHT - yTop1)} m ${num(x2)} ${num(PAGE_HEIGHT - yTop2)} l S`,
    );
  }

  finish(): Uint8Array {
    if (this.current.length > 0) {
      this.pages.push(this.current);
      this.current = [];
    }
    return serialize(this.pages);
  }
}

function serialize(pages: string[][]): Uint8Array {
  const pageCount = pages.length;
  const firstPageObject = 5;
  const totalObjects = 4 + pageCount * 2;

  const objects: string[] = new Array(totalObjects + 1).fill('');
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  const kids: string[] = [];
  pages.forEach((ops, index) => {
    const pageObject = firstPageObject + index * 2;
    const contentObject = pageObject + 1;
    kids.push(`${pageObject} 0 R`);

    const stream = ops.join('\n');
    objects[pageObject] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] ` +
      `/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObject} 0 R >>`;
    objects[contentObject] =
      `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });

  objects[2] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${pageCount} >>`;

  const chunks: string[] = [];
  let offset = 0;
  const push = (chunk: string) => {
    chunks.push(chunk);
    offset += Buffer.byteLength(chunk, 'latin1');
  };

  push('%PDF-1.4\n%\u00E2\u00E3\u00CF\u00D3\n');

  const offsets: number[] = new Array(totalObjects + 1).fill(0);
  for (let i = 1; i <= totalObjects; i += 1) {
    offsets[i] = offset;
    push(`${i} 0 obj\n${objects[i]}\nendobj\n`);
  }

  const xrefOffset = offset;
  push(`xref\n0 ${totalObjects + 1}\n`);
  push('0000000000 65535 f \n');
  for (let i = 1; i <= totalObjects; i += 1) {
    push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  push(`trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  return new Uint8Array(Buffer.from(chunks.join(''), 'latin1'));
}

// ---------------------------------------------------------------------------
// Invoice layout
// ---------------------------------------------------------------------------

const COL = {
  desc: MARGIN,
  descWidth: 320,
  qty: MARGIN + 320,
  qtyWidth: 40,
  rate: MARGIN + 360,
  rateWidth: 50,
  tax: MARGIN + 410,
  taxWidth: 36,
  total: PAGE_WIDTH - MARGIN - 70,
  totalWidth: 70,
};

function drawPageFooter(pdf: PdfWriter, data: InvoicePdfData): void {
  const footerTop = PAGE_HEIGHT - MARGIN + 4;
  pdf.line(MARGIN, footerTop - 8, PAGE_WIDTH - MARGIN, footerTop - 8);
  pdf.text(`Thank you for choosing ${BUSINESS_NAME}!`, PAGE_WIDTH / 2 - measureText(`Thank you for choosing ${BUSINESS_NAME}!`, 9, true) / 2, footerTop + 6, {
    size: 9,
    bold: true,
    color: NAVY,
  });
  const contact = `Questions? Call ${PRIMARY_PHONE_DISPLAY} or email ${BUSINESS_EMAIL}`;
  pdf.text(contact, PAGE_WIDTH / 2 - measureText(contact, 7.5) / 2, footerTop + 18, { size: 7.5, color: MUTED });
  const reference = `Please reference invoice ${data.invoiceNumber} when making payment.`;
  pdf.text(reference, PAGE_WIDTH / 2 - measureText(reference, 7.5) / 2, footerTop + 28, { size: 7.5, color: MUTED });
}

function drawContinuationHeader(pdf: PdfWriter, data: InvoicePdfData): void {
  pdf.fillRect(0, 0, PAGE_WIDTH, 44, NAVY);
  pdf.text(BUSINESS_NAME, MARGIN, 27, { size: 12, bold: true, color: WHITE });
  pdf.rightText(`INVOICE ${data.invoiceNumber} (continued)`, PAGE_WIDTH - MARGIN, 27, {
    size: 10,
    bold: true,
    color: WHITE,
  });
  pdf.cursor = 68;
}

function drawTableHeader(pdf: PdfWriter): void {
  const top = pdf.cursor;
  pdf.fillRect(MARGIN, top, CONTENT_WIDTH, 20, { r: 0.95, g: 0.96, b: 0.97 });
  const baseline = top + 13.5;
  pdf.text('DESCRIPTION', COL.desc + 6, baseline, { size: 7.5, bold: true, color: INK });
  pdf.rightText('QTY', COL.qty + COL.qtyWidth - 4, baseline, { size: 7.5, bold: true, color: INK });
  pdf.rightText('RATE', COL.rate + COL.rateWidth - 4, baseline, { size: 7.5, bold: true, color: INK });
  pdf.rightText('TAX', COL.tax + COL.taxWidth - 4, baseline, { size: 7.5, bold: true, color: INK });
  pdf.rightText('TOTAL', COL.total + COL.totalWidth, baseline, { size: 7.5, bold: true, color: INK });
  pdf.cursor = top + 20;
}

function drawLineItem(pdf: PdfWriter, item: InvoicePdfLineItem, data: InvoicePdfData): void {
  const descWidth = COL.descWidth - 12;

  const meta: string[] = [];
  if (item.serviceDate) meta.push(`Date: ${formatPdfDate(item.serviceDate)}`);
  if (item.technicianName) meta.push(`Tech: ${item.technicianName}`);
  if (item.serviceType) meta.push(`Service: ${item.serviceType}`);
  if (item.servicedArea) meta.push(`Area: ${item.servicedArea}`);
  if (item.serviceAddress) meta.push(`Location: ${item.serviceAddress}`);

  const descriptionLines = wrapText(item.description ?? '', descWidth, 8.5);
  const metaLines = meta.length > 0 ? wrapText(meta.join('  |  '), descWidth, 7.5) : [];
  const materialText = formatMaterials(item.materials);
  const materialLines = materialText ? wrapText(materialText, descWidth, 7.5) : [];

  const lineCount = Math.max(1, metaLines.length + descriptionLines.length + materialLines.length);
  const rowHeight = Math.max(22, lineCount * 10 + 10);

  // Break the row to the next page rather than splitting it.
  if (pdf.cursor + rowHeight > PAGE_HEIGHT - FOOTER_RESERVE) {
    drawPageFooter(pdf, data);
    pdf.beginPage();
    drawContinuationHeader(pdf, data);
    drawTableHeader(pdf);
  }

  const top = pdf.cursor;
  let baseline = top + 12;

  for (const line of metaLines) {
    pdf.text(line, COL.desc + 6, baseline, { size: 7.5, color: MUTED });
    baseline += 10;
  }
  for (const line of descriptionLines.length > 0 ? descriptionLines : ['']) {
    pdf.text(line, COL.desc + 6, baseline, { size: 8.5, color: INK });
    baseline += 10;
  }
  for (const line of materialLines) {
    pdf.text(line, COL.desc + 6, baseline, { size: 7.5, color: MUTED });
    baseline += 10;
  }

  const qty = item.quantity ?? '';
  const rate = formatMoney(item.unitRate);
  const taxRate = item.taxRate === null || item.taxRate === undefined || item.taxRate === ''
    ? '0%'
    : `${Number(item.taxRate)}%`;
  const lineTotal = item.lineTotal !== null && item.lineTotal !== undefined && item.lineTotal !== ''
    ? formatMoney(item.lineTotal)
    : formatMoney(Number(item.quantity || 0) * Number(item.unitRate || 0));

  pdf.rightText(String(qty), COL.qty + COL.qtyWidth - 4, top + 12, { size: 8.5, color: INK });
  pdf.rightText(rate, COL.rate + COL.rateWidth - 4, top + 12, { size: 8.5, color: INK });
  pdf.rightText(taxRate, COL.tax + COL.taxWidth - 4, top + 12, { size: 8.5, color: INK });
  pdf.rightText(lineTotal, COL.total + COL.totalWidth, top + 12, { size: 8.5, color: INK });

  pdf.line(MARGIN, top + rowHeight, PAGE_WIDTH - MARGIN, top + rowHeight, RULE, 0.4);
  pdf.cursor = top + rowHeight;
}

/** Builds a complete invoice PDF. Returns the raw bytes of a PDF 1.4 file. */
export function buildInvoicePdf(data: InvoicePdfData): Uint8Array {
  const pdf = new PdfWriter();
  const client = data.client ?? null;

  // --- Header band -------------------------------------------------------
  pdf.fillRect(0, 0, PAGE_WIDTH, 96, NAVY);
  pdf.text(BUSINESS_NAME, MARGIN, 38, { size: 19, bold: true, color: WHITE });
  pdf.text(
    `${PRIMARY_PHONE_DISPLAY}  |  ${BUSINESS_EMAIL}  |  ${SITE_URL.replace(/^https?:\/\//, '')}`,
    MARGIN,
    56,
    { size: 8, color: WHITE },
  );
  pdf.text('INVOICE', PAGE_WIDTH - MARGIN - measureText('INVOICE', 9), 30, { size: 9, color: WHITE });
  pdf.rightText(data.invoiceNumber, PAGE_WIDTH - MARGIN, 48, { size: 15, bold: true, color: WHITE });
  pdf.rightText(`Status: ${String(data.status || '').toUpperCase()}`, PAGE_WIDTH - MARGIN, 64, {
    size: 8,
    color: WHITE,
  });

  pdf.cursor = 124;

  // --- Bill to / details -------------------------------------------------
  const detailX = 366;
  pdf.text('BILL TO', MARGIN, pdf.cursor, { size: 7.5, bold: true, color: MUTED });
  pdf.text('INVOICE DETAILS', detailX, pdf.cursor, { size: 7.5, bold: true, color: MUTED });
  pdf.cursor += 12;

  let leftY = pdf.cursor;
  pdf.text(client?.name || '—', MARGIN, leftY, { size: 11, bold: true, color: INK });
  leftY += 14;

  const addressLines = client?.address ? wrapText(client.address, 250, 8.5) : [];
  for (const line of addressLines) {
    pdf.text(line, MARGIN, leftY, { size: 8.5, color: INK });
    leftY += 11;
  }
  if (client?.phone) {
    pdf.text(client.phone, MARGIN, leftY, { size: 8.5, color: INK });
    leftY += 11;
  }
  if (client?.email) {
    pdf.text(client.email, MARGIN, leftY, { size: 8.5, color: INK });
    leftY += 11;
  }
  if (client?.propertyType) {
    const property = client.propertyType.charAt(0).toUpperCase() + client.propertyType.slice(1);
    pdf.text(`Property: ${property}`, MARGIN, leftY, { size: 7.5, color: MUTED });
    leftY += 11;
  }

  let detailY = pdf.cursor;
  const details: Array<[string, string, boolean]> = [
    ['Invoice date:', formatPdfDate(data.issueDate), false],
    ['Due date:', formatPdfDate(data.dueDate), false],
    ['Total due:', formatMoney(data.total), true],
  ];
  for (const [label, value, bold] of details) {
    pdf.text(label, detailX, detailY, { size: 8.5, color: MUTED });
    pdf.text(value, detailX + 74, detailY, { size: 8.5, bold, color: bold ? NAVY : INK });
    detailY += 13;
  }

  pdf.cursor = Math.max(leftY, detailY) + 10;
  pdf.line(MARGIN, pdf.cursor, PAGE_WIDTH - MARGIN, pdf.cursor);
  pdf.cursor += 12;

  // --- Line items --------------------------------------------------------
  drawTableHeader(pdf);

  if (data.lineItems.length === 0) {
    pdf.text('No line items on this invoice.', MARGIN + 6, pdf.cursor + 14, { size: 8.5, color: MUTED });
    pdf.cursor += 26;
  } else {
    for (const item of data.lineItems) {
      drawLineItem(pdf, item, data);
    }
  }

  // --- Totals ------------------------------------------------------------
  pdf.cursor += 10;
  if (pdf.cursor + 90 > PAGE_HEIGHT - FOOTER_RESERVE) {
    pdf.beginPage();
    drawContinuationHeader(pdf, data);
  }

  const totalsLabelX = PAGE_WIDTH - MARGIN - 190;
  const totalsValueX = PAGE_WIDTH - MARGIN;
  pdf.text('Subtotal', totalsLabelX, pdf.cursor, { size: 9, color: MUTED });
  pdf.rightText(formatMoney(data.subtotal), totalsValueX, pdf.cursor, { size: 9, color: INK });
  pdf.cursor += 14;

  pdf.text('Tax', totalsLabelX, pdf.cursor, { size: 9, color: MUTED });
  pdf.rightText(formatMoney(data.taxTotal ?? 0), totalsValueX, pdf.cursor, { size: 9, color: INK });
  pdf.cursor += 8;

  pdf.line(totalsLabelX, pdf.cursor, PAGE_WIDTH - MARGIN, pdf.cursor);
  pdf.cursor += 14;

  pdf.text('Total due', totalsLabelX, pdf.cursor, { size: 11.5, bold: true, color: NAVY });
  pdf.rightText(formatMoney(data.total), totalsValueX, pdf.cursor, { size: 11.5, bold: true, color: NAVY });
  pdf.cursor += 22;

  if (data.paymentAmount !== undefined && data.paymentAmount !== null && data.paymentAmount !== '') {
    const method = data.paymentMethod ? ` via ${data.paymentMethod}` : '';
    pdf.text(`Payment received: ${formatMoney(data.paymentAmount)}${method}`, totalsLabelX, pdf.cursor, {
      size: 8.5,
      color: MUTED,
    });
    pdf.cursor += 14;
  }

  // --- Notes -------------------------------------------------------------
  if (data.notes && String(data.notes).trim() !== '') {
    if (pdf.cursor + 50 > PAGE_HEIGHT - FOOTER_RESERVE) {
      pdf.beginPage();
      drawContinuationHeader(pdf, data);
    }
    pdf.line(MARGIN, pdf.cursor, PAGE_WIDTH - MARGIN, pdf.cursor);
    pdf.cursor += 12;
    pdf.text('NOTES', MARGIN, pdf.cursor, { size: 7.5, bold: true, color: MUTED });
    pdf.cursor += 11;
    for (const line of wrapText(data.notes, CONTENT_WIDTH, 8)) {
      pdf.text(line, MARGIN, pdf.cursor, { size: 8, color: INK });
      pdf.cursor += 10;
    }
  }

  drawPageFooter(pdf, data);

  return pdf.finish();
}
