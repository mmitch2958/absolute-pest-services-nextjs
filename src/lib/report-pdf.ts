/**
 * Server-rendered service report PDF (STE-587 P11).
 *
 * The legacy app built its report PDF in the browser with `jspdf` and could
 * only print the rows already loaded on the page. APS has no PDF dependency and
 * its lockfile cannot be regenerated on this host, so the document is written
 * here with the built-in Helvetica faces only. It runs on the server over the
 * complete filtered result set, so the printed totals match the CSV export and
 * the on-screen summary.
 *
 * The row shape is the one returned by `/api/admin/reports` (`ReportRow` in
 * `reports.ts`), including the invoiced and paid totals per visit.
 *
 * Photos are not embedded: the writer has no image support and a report can
 * span thousands of visits. The per-visit photo strip already exists in the
 * admin job-log screen.
 */
import {
  BUSINESS_EMAIL,
  BUSINESS_NAME,
  PRIMARY_PHONE_DISPLAY,
} from './business-profile';
import {
  PAGE_HEIGHT,
  PAGE_WIDTH,
  PDF_BRAND,
  PDF_INK,
  PDF_MUTED,
  PDF_RULE,
  PDF_WHITE,
  PdfWriter,
  formatMoney,
  formatPdfTimestamp,
  wrapText,
} from './pdf-doc';
import {
  type ReportFilters,
  type ReportRow,
  summarizeReportRows,
} from './reports';

const MARGIN = 48;
const CONTENT_WIDTH = PAGE_WIDTH - MARGIN * 2;
const FOOTER_RESERVE = 96;
const CELL_PAD = 4;

/**
 * A PDF is generated in memory and sent as one file. Past this size the
 * request is refused with a clear message instead of building a huge document
 * that most browsers cannot open. CSV export is not limited by this: it
 * streams a much smaller representation of the same rows.
 */
export const PDF_MAX_ROWS = 5000;

/** Message shown when a range is too large for one PDF. */
export function pdfRowLimitMessage(total: number): string {
  return `This range has ${total} visits. A single PDF holds up to ${PDF_MAX_ROWS}; narrow the dates or add a filter.`;
}

const COLUMNS = {
  date: { x: MARGIN, width: 52 },
  technician: { x: MARGIN + 52, width: 72 },
  customer: { x: MARGIN + 124, width: 96 },
  location: { x: MARGIN + 220, width: 84 },
  status: { x: MARGIN + 304, width: 52 },
  job: { x: MARGIN + 356, width: 48 },
  invoiced: { x: MARGIN + 404, width: 52 },
  paid: { x: MARGIN + 456, width: 60 },
};

const SHORT_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/** `Completed` from `completed`; unknown values are shown as written. */
export function statusLabel(status: string | null): string {
  return String(status ?? '')
    .split('_')
    .map((word) => (word === '' ? word : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(' ');
}

/** Compact table date (`Nov 2, 2026`), without a time-zone shift. */
function formatShortDate(value: string | null | undefined): string {
  if (!value) return '—';
  const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '—';
  const month = SHORT_MONTHS[Number(match[2]) - 1];
  if (!month) return '—';
  return `${month} ${Number(match[3])}, ${match[1]}`;
}

/** Human label for the covered period, used by the PDF header and filename. */
export function reportPeriodLabel(
  filters: Pick<ReportFilters, 'dateFrom' | 'dateTo'>,
): string {
  if (filters.dateFrom !== null && filters.dateTo !== null) {
    return filters.dateFrom === filters.dateTo
      ? filters.dateFrom
      : `${filters.dateFrom} to ${filters.dateTo}`;
  }
  if (filters.dateFrom !== null) return `From ${filters.dateFrom}`;
  if (filters.dateTo !== null) return `Through ${filters.dateTo}`;
  return 'All dates';
}

/** One-line description of the applied filters, for the PDF header. */
export function reportFilterSummary(
  filters: ReportFilters,
  labels: { employeeName?: string | null; clientName?: string | null } = {},
): string {
  const parts: string[] = [`Period: ${reportPeriodLabel(filters)}`];
  if (filters.status !== null) parts.push(`Status: ${statusLabel(filters.status)}`);
  if (labels.employeeName) parts.push(`Technician: ${labels.employeeName}`);
  if (labels.clientName) parts.push(`Client: ${labels.clientName}`);
  if (parts.length === 1) parts.push('All visits');
  return parts.join('   |   ');
}

export interface ReportPdfInput {
  filters: ReportFilters;
  rows: ReportRow[];
  labels?: { employeeName?: string | null; clientName?: string | null };
  /** Injectable clock so tests are deterministic. */
  generatedAt?: Date;
}

function drawFooter(pdf: PdfWriter, period: string, generatedAt: Date): void {
  const ruleTop = PAGE_HEIGHT - MARGIN - 26;
  pdf.line(MARGIN, ruleTop, PAGE_WIDTH - MARGIN, ruleTop, PDF_RULE);
  const contact = `${BUSINESS_NAME}  |  ${PRIMARY_PHONE_DISPLAY}  |  ${BUSINESS_EMAIL}`;
  pdf.centeredText(contact, PAGE_WIDTH / 2, ruleTop + 14, { size: 7.5, color: PDF_MUTED });
  const reference = `Service report — ${period}  |  Generated ${formatPdfTimestamp(generatedAt)}`;
  pdf.centeredText(reference, PAGE_WIDTH / 2, ruleTop + 25, { size: 7, color: PDF_MUTED });
}

function drawContinuationHeader(pdf: PdfWriter, period: string): void {
  pdf.fillRect(0, 0, PAGE_WIDTH, 34, PDF_BRAND);
  pdf.text(BUSINESS_NAME, MARGIN, 22, { size: 10, bold: true, color: PDF_WHITE });
  pdf.rightText('SERVICE REPORT (continued)', PAGE_WIDTH - MARGIN, 22, {
    size: 9,
    bold: true,
    color: PDF_WHITE,
  });
  pdf.text(period, MARGIN, 50, { size: 8, color: PDF_MUTED });
  pdf.cursor = 66;
}

function drawTableHeader(pdf: PdfWriter): void {
  const top = pdf.cursor;
  pdf.fillRect(MARGIN, top, CONTENT_WIDTH, 18, { r: 0.94, g: 0.95, b: 0.96 });
  const baseline = top + 12.5;
  pdf.text('DATE', COLUMNS.date.x + CELL_PAD, baseline, { size: 6.5, bold: true });
  pdf.text('TECHNICIAN', COLUMNS.technician.x + CELL_PAD, baseline, { size: 6.5, bold: true });
  pdf.text('CUSTOMER', COLUMNS.customer.x + CELL_PAD, baseline, { size: 6.5, bold: true });
  pdf.text('LOCATION', COLUMNS.location.x + CELL_PAD, baseline, { size: 6.5, bold: true });
  pdf.text('STATUS', COLUMNS.status.x + CELL_PAD, baseline, { size: 6.5, bold: true });
  pdf.rightText('JOB', COLUMNS.job.x + COLUMNS.job.width - CELL_PAD, baseline, {
    size: 6.5,
    bold: true,
  });
  pdf.rightText('INVOICED', COLUMNS.invoiced.x + COLUMNS.invoiced.width - CELL_PAD, baseline, {
    size: 6.5,
    bold: true,
  });
  pdf.rightText('PAID', COLUMNS.paid.x + COLUMNS.paid.width - CELL_PAD, baseline, {
    size: 6.5,
    bold: true,
  });
  pdf.cursor = top + 18;
}

function moneyCell(value: string | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  return formatMoney(value);
}

function drawVisitRow(pdf: PdfWriter, row: ReportRow, period: string, generatedAt: Date): void {
  const date = formatShortDate(row.jobDate);
  const technician = (row.employeeName ?? '').trim() || 'Unassigned';
  const customer = (row.clientName ?? '').trim() || (row.customerName ?? '').trim() || '—';
  const location = (row.siteLocation ?? '').trim() || '—';
  const status = statusLabel(row.status) || '—';

  const cellLines = (text: string, width: number): string[] =>
    wrapText(text, width - CELL_PAD * 2, 6.5);

  const dateLines = cellLines(date, COLUMNS.date.width);
  const technicianLines = cellLines(technician, COLUMNS.technician.width);
  const customerLines = cellLines(customer, COLUMNS.customer.width);
  const locationLines = cellLines(location, COLUMNS.location.width);
  const statusLines = cellLines(status, COLUMNS.status.width);

  const lineCount = Math.max(
    dateLines.length,
    technicianLines.length,
    customerLines.length,
    locationLines.length,
    statusLines.length,
    1,
  );
  const rowHeight = Math.max(18, lineCount * 8.5 + 8);

  if (pdf.cursor + rowHeight > PAGE_HEIGHT - FOOTER_RESERVE) {
    drawFooter(pdf, period, generatedAt);
    pdf.beginPage();
    drawContinuationHeader(pdf, period);
    drawTableHeader(pdf);
  }

  const top = pdf.cursor;
  const baseline = top + 11.5;

  const paint = (lines: string[], x: number) => {
    let y = baseline;
    for (const line of lines) {
      pdf.text(line, x + CELL_PAD, y, { size: 6.5, color: PDF_INK });
      y += 8.5;
    }
  };

  paint(dateLines, COLUMNS.date.x);
  paint(technicianLines, COLUMNS.technician.x);
  paint(customerLines, COLUMNS.customer.x);
  paint(locationLines, COLUMNS.location.x);
  paint(statusLines, COLUMNS.status.x);

  const moneyOptions = { size: 6.5, color: PDF_INK };
  pdf.rightText(moneyCell(row.amount), COLUMNS.job.x + COLUMNS.job.width - CELL_PAD, baseline, moneyOptions);
  pdf.rightText(
    formatMoney(row.invoicedTotal ?? '0'),
    COLUMNS.invoiced.x + COLUMNS.invoiced.width - CELL_PAD,
    baseline,
    moneyOptions,
  );
  pdf.rightText(
    formatMoney(row.paidTotal ?? '0'),
    COLUMNS.paid.x + COLUMNS.paid.width - CELL_PAD,
    baseline,
    moneyOptions,
  );

  pdf.line(
    MARGIN,
    top + rowHeight,
    PAGE_WIDTH - MARGIN,
    top + rowHeight,
    { r: 0.93, g: 0.94, b: 0.95 },
    0.4,
  );
  pdf.cursor = top + rowHeight;
}

/** Renders the report. The returned buffer is a complete PDF 1.4 file. */
export function buildReportPdf(input: ReportPdfInput): Uint8Array {
  const { filters, rows } = input;
  const labels = input.labels ?? {};
  const generatedAt = input.generatedAt ?? new Date();
  const period = reportPeriodLabel(filters);
  const summary = summarizeReportRows(rows);

  let visitsWithoutAmount = 0;
  const byStatus = new Map<string, number>();
  for (const row of rows) {
    if (row.amount === null || row.amount === undefined || row.amount === '') {
      visitsWithoutAmount += 1;
    }
    const key = row.status || 'unknown';
    byStatus.set(key, (byStatus.get(key) ?? 0) + 1);
  }
  const statusEntries = [...byStatus.entries()].sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  );

  const pdf = new PdfWriter(MARGIN);

  // Brand band
  pdf.fillRect(0, 0, PAGE_WIDTH, 54, PDF_BRAND);
  pdf.text(BUSINESS_NAME, MARGIN, 26, { size: 15, bold: true, color: PDF_WHITE });
  pdf.text('SERVICE REPORT', MARGIN, 42, { size: 8, color: { r: 0.85, g: 0.93, b: 0.86 } });
  pdf.rightText(period, PAGE_WIDTH - MARGIN, 30, { size: 11, bold: true, color: PDF_WHITE });

  // Filter summary
  pdf.cursor = 74;
  for (const line of wrapText(reportFilterSummary(filters, labels), CONTENT_WIDTH, 8)) {
    pdf.text(line, MARGIN, pdf.cursor, { size: 8, color: PDF_MUTED });
    pdf.cursor += 10;
  }
  pdf.text(`Generated ${formatPdfTimestamp(generatedAt)}`, MARGIN, pdf.cursor, {
    size: 8,
    color: PDF_MUTED,
  });
  pdf.cursor += 18;

  // Summary cards
  const cardGap = 10;
  const cardWidth = (CONTENT_WIDTH - cardGap * 3) / 4;
  const cardTop = pdf.cursor;
  const cardHeight = 46;
  const cards: Array<{ label: string; value: string }> = [
    { label: 'VISITS', value: String(summary.jobCount) },
    { label: 'JOB VALUE', value: formatMoney(summary.jobAmount) },
    { label: 'INVOICED', value: formatMoney(summary.invoicedTotal) },
    { label: 'PAID', value: formatMoney(summary.paidTotal) },
  ];

  cards.forEach((card, index) => {
    const x = MARGIN + index * (cardWidth + cardGap);
    pdf.fillRect(x, cardTop, cardWidth, cardHeight, { r: 0.96, g: 0.97, b: 0.96 });
    pdf.text(card.label, x + 8, cardTop + 16, { size: 6.5, bold: true, color: PDF_MUTED });
    pdf.text(card.value, x + 8, cardTop + 36, { size: 13, bold: true, color: PDF_INK });
  });
  pdf.cursor = cardTop + cardHeight + 14;

  if (visitsWithoutAmount > 0) {
    pdf.text(
      `${visitsWithoutAmount} ${visitsWithoutAmount === 1 ? 'visit has' : 'visits have'} no amount and are excluded from the job value.`,
      MARGIN,
      pdf.cursor,
      { size: 7.5, color: PDF_MUTED },
    );
    pdf.cursor += 12;
  }

  // Status mix
  if (statusEntries.length > 0) {
    const statusText = `Status mix: ${statusEntries
      .map(([status, visits]) => `${statusLabel(status)} ${visits}`)
      .join('   ·   ')}`;
    for (const line of wrapText(statusText, CONTENT_WIDTH, 8)) {
      pdf.text(line, MARGIN, pdf.cursor, { size: 8, color: PDF_INK });
      pdf.cursor += 10;
    }
    pdf.cursor += 10;
  }

  // Visits table
  pdf.text('SERVICE VISITS', MARGIN, pdf.cursor, { size: 8, bold: true, color: PDF_BRAND });
  pdf.cursor += 10;
  drawTableHeader(pdf);

  if (rows.length === 0) {
    pdf.text('No service visits match these filters.', MARGIN + 4, pdf.cursor + 14, {
      size: 8,
      color: PDF_MUTED,
    });
    pdf.cursor += 24;
  } else {
    for (const row of rows) {
      drawVisitRow(pdf, row, period, generatedAt);
    }
  }

  drawFooter(pdf, period, generatedAt);

  return pdf.finish();
}

/** Attachment name for the PDF, safe for a Content-Disposition header. */
export function reportPdfFileName(
  filters: Pick<ReportFilters, 'dateFrom' | 'dateTo'>,
): string {
  const from = filters.dateFrom ?? 'start';
  const to = filters.dateTo ?? 'today';
  const range = from === to ? from : `${from}_to_${to}`;
  return `APS_Service_Report_${range}`.replace(/[^A-Za-z0-9._-]+/g, '-') + '.pdf';
}

/** Width of a rendered column, exported for tests. */
export function reportColumnWidths(): Record<string, number> {
  return Object.fromEntries(
    Object.entries(COLUMNS).map(([key, value]) => [key, value.width]),
  );
}

/** Total content width, exported so tests can prove columns fit the page. */
export function reportContentWidth(): number {
  return CONTENT_WIDTH;
}
