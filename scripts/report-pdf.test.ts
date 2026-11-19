import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  PDF_MAX_ROWS,
  buildReportPdf,
  pdfRowLimitMessage,
  reportColumnWidths,
  reportContentWidth,
  reportFilterSummary,
  reportPdfFileName,
  statusLabel,
} from '../src/lib/report-pdf';
import { parseReportFilters, type ReportRow } from '../src/lib/reports';

const GENERATED_AT = new Date('2026-11-16T15:00:00.000Z');

function row(overrides: Partial<ReportRow> = {}): ReportRow {
  return {
    id: 1,
    jobDate: '2026-11-02',
    customerName: 'Doe, Jane',
    clientName: 'Doe, Jane',
    employeeName: 'Alex Tech',
    siteLocation: 'Main house',
    servicedArea: 'Kitchen',
    status: 'completed',
    amount: '200.00',
    invoicedTotal: '200.00',
    paidTotal: '0.00',
    ...overrides,
  };
}

function toText(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('latin1');
}

function build(rows: ReportRow[], query: Record<string, string> = {}) {
  return toText(
    buildReportPdf({
      filters: parseReportFilters(query),
      rows,
      generatedAt: GENERATED_AT,
    }),
  );
}

test('produces a complete PDF 1.4 file', () => {
  const pdf = build([row()]);
  assert.ok(pdf.startsWith('%PDF-1.4\n'));
  assert.ok(pdf.trimEnd().endsWith('%%EOF'));
  assert.match(pdf, /\/Type \/Catalog/);
  assert.match(pdf, /\/BaseFont \/Helvetica-Bold/);
});

test('every cross-reference offset points at its object', () => {
  const pdf = build([row()]);
  const startxrefMatch = pdf.match(/startxref\n(\d+)\n%%EOF/);
  assert.ok(startxrefMatch, 'startxref must be present');
  const xrefOffset = Number(startxrefMatch![1]);
  assert.equal(pdf.slice(xrefOffset, xrefOffset + 4), 'xref');

  const header = pdf.slice(xrefOffset).match(/^xref\n0 (\d+)\n/);
  assert.ok(header, 'xref header must be present');
  const objectCount = Number(header![1]) - 1;

  const body = pdf.slice(xrefOffset + header![0].length);
  const entries = body.split('\n').filter((line) => /^\d{10} 00000 n $/.test(line));
  assert.equal(entries.length, objectCount);

  entries.forEach((entry, index) => {
    const offset = Number(entry.slice(0, 10));
    assert.equal(
      pdf.slice(offset, offset + `${index + 1} 0 obj`.length),
      `${index + 1} 0 obj`,
      `object ${index + 1} offset is wrong`,
    );
  });
});

test('declares one page object per page and a matching count', () => {
  const pdf = build([row()]);
  const pageObjects = pdf.match(/\/Type \/Page\b(?!s)/g) ?? [];
  const count = pdf.match(/\/Count (\d+)/);
  assert.ok(count);
  assert.equal(Number(count![1]), pageObjects.length);
});

test('prints the period, filter summary and totals', () => {
  const pdf = build(
    [row({ amount: '200.00' }), row({ id: 2, amount: '350.50' })],
    { dateFrom: '2026-11-01', dateTo: '2026-11-30', status: 'completed' },
  );
  assert.match(pdf, /2026-11-01 to 2026-11-30/);
  assert.match(pdf, /Status: Completed/);
  assert.match(pdf, /\$550\.50/);
  assert.match(pdf, /SERVICE VISITS/);
  assert.match(pdf, /Generated Nov 16, 2026/);
});

test('names the technician and client filters when they are applied', () => {
  const bytes = buildReportPdf({
    filters: parseReportFilters({ employeeId: '3', clientId: '10' }),
    rows: [row()],
    labels: { employeeName: 'Alex Tech', clientName: 'Doe, Jane' },
    generatedAt: GENERATED_AT,
  });
  const pdf = toText(bytes);
  assert.match(pdf, /Technician: Alex Tech/);
  assert.match(pdf, /Client: Doe, Jane/);
});

test('prints the job, invoiced and paid columns', () => {
  const pdf = build([
    row({ amount: '200.00', invoicedTotal: '450.00', paidTotal: '150.00' }),
  ]);
  assert.match(pdf, /INVOICED/);
  assert.match(pdf, /\$200\.00/);
  assert.match(pdf, /\$450\.00/);
  assert.match(pdf, /\$150\.00/);
});

test('escapes parentheses and backslashes in visit text', () => {
  const pdf = build([row({ clientName: 'Doe (rear) \\ alley' })]);
  assert.match(pdf, /Doe \\\(rear\\\) \\\\ alley/);
});

test('replaces characters the built-in fonts cannot draw', () => {
  const pdf = build([row({ siteLocation: 'Café Zoë', clientName: 'Ants — “mostly”' })]);
  assert.match(pdf, /Caf\? Zo\?/);
  assert.match(pdf, /Ants - "mostly"/);
});

test('says so when nothing matches', () => {
  const pdf = build([]);
  assert.match(pdf, /No service visits match these filters\./);
});

test('adds pages and repeats the table header for a long report', () => {
  const rows = Array.from({ length: 150 }, (_, index) =>
    row({
      id: index + 1,
      jobDate: `2026-11-${String((index % 28) + 1).padStart(2, '0')}`,
      siteLocation: `Visit ${index + 1}: rear yard and detached garage with a longer address`,
      amount: '200.00',
      invoicedTotal: '200.00',
      paidTotal: '200.00',
    }),
  );
  const pdf = build(rows);
  const count = pdf.match(/\/Count (\d+)/);
  assert.ok(count);
  assert.ok(Number(count![1]) > 1, 'a 150-row report needs more than one page');
  assert.match(pdf, /SERVICE REPORT \\\(continued\\\)/);
  assert.match(pdf, /\(DATE\) Tj/);
  assert.equal((pdf.match(/TECHNICIAN/g) ?? []).length >= 2, true);
});

test('keeps the table columns inside the printable width', () => {
  const widths = reportColumnWidths();
  const total = Object.values(widths).reduce((sum, width) => sum + width, 0);
  assert.equal(total, reportContentWidth());
  assert.ok(total <= 612 - 48 * 2 + 0.001);
});

test('a report with no amounts says so instead of printing a wrong total', () => {
  const pdf = build([row({ amount: null }), row({ id: 2, amount: null })]);
  assert.match(pdf, /2 visits have no amount and are excluded from the job value\./);
  assert.match(pdf, /\$0\.00/);
});

test('a range larger than one PDF is refused by message, not truncated', () => {
  const message = pdfRowLimitMessage(PDF_MAX_ROWS + 25);
  assert.match(message, new RegExp(String(PDF_MAX_ROWS + 25)));
  assert.match(message, new RegExp(String(PDF_MAX_ROWS)));
  assert.match(message, /narrow the dates/);
});

test('the file name states the covered range and ends in .pdf', () => {
  assert.equal(
    reportPdfFileName({ dateFrom: '2026-11-01', dateTo: '2026-11-30' }),
    'APS_Service_Report_2026-11-01_to_2026-11-30.pdf',
  );
  assert.equal(
    reportPdfFileName({ dateFrom: null, dateTo: null }),
    'APS_Service_Report_start_to_today.pdf',
  );
});

test('the filter summary lists only the filters that are set', () => {
  const filters = parseReportFilters({ dateFrom: '2026-11-01', dateTo: '2026-11-30' });
  assert.equal(reportFilterSummary(filters), 'Period: 2026-11-01 to 2026-11-30   |   All visits');
  assert.equal(statusLabel('in_progress'), 'In Progress');
});
