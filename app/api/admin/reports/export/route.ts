import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-session';
import { sql } from '@/lib/db';
import { isJobLogFilterError } from '@/lib/job-log-filters';
import {
  REPORT_CSV_HEADERS,
  normalizeReportRow,
  parseReportFilters,
  reportCsvFileName,
  reportRowCsvValues,
  toCsv,
} from '@/lib/reports';
import {
  PDF_MAX_ROWS,
  buildReportPdf,
  pdfRowLimitMessage,
  reportPdfFileName,
} from '@/lib/report-pdf';
import { reportCountQuery, reportRowsQuery } from '@/lib/report-sql';

export const dynamic = 'force-dynamic';

async function requireAdmin() {
  const session = await getAdminSession();
  if (!session.userId || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

/** Names for the technician and client filters, for the PDF header. */
async function loadFilterLabels(
  employeeId: number | null,
  clientId: number | null,
): Promise<{ employeeName: string | null; clientName: string | null }> {
  const employees = employeeId === null
    ? []
    : ((await sql`
        SELECT name FROM field_employees WHERE id = ${employeeId}::int
      `) as Array<{ name: string }>);
  const clients = clientId === null
    ? []
    : ((await sql`
        SELECT name FROM clients WHERE id = ${clientId}::int
      `) as Array<{ name: string }>);
  return {
    employeeName: employees[0]?.name ?? null,
    clientName: clients[0]?.name ?? null,
  };
}

/**
 * GET /api/admin/reports/export?format=csv|pdf
 *
 * Same filters and the same row query as `/api/admin/reports`, so a downloaded
 * file always matches the totals on screen. Both formats cover the whole
 * filtered set, not one page. CSV is the default format; a PDF is refused when
 * the range is larger than one document can hold, and the message says so
 * instead of printing partial totals.
 *
 * Files are generated per request and stored nowhere.
 */
export async function GET(request: NextRequest) {
  const authError = await requireAdmin();
  if (authError) return authError;

  const { searchParams } = new URL(request.url);
  const format = (searchParams.get('format') ?? 'csv').toLowerCase();
  if (format !== 'csv' && format !== 'pdf') {
    return NextResponse.json(
      { error: 'Format must be "csv" or "pdf".' },
      { status: 400 },
    );
  }

  let filters;
  try {
    filters = parseReportFilters({
      dateFrom: searchParams.get('dateFrom'),
      dateTo: searchParams.get('dateTo'),
      status: searchParams.get('status'),
      employeeId: searchParams.get('employeeId'),
      clientId: searchParams.get('clientId'),
    });
  } catch (err) {
    if (isJobLogFilterError(err)) {
      return NextResponse.json({ error: err.message }, { status: 400 });
    }
    throw err;
  }

  const { dateFrom, dateTo, status, employeeId, clientId } = filters;

  try {
    if (format === 'pdf') {
      // Count first: a huge range is refused before its rows are loaded.
      const counted = (await reportCountQuery(
        dateFrom,
        dateTo,
        status,
        employeeId,
        clientId,
      )) as Array<{ total: number | string }>;
      const total = counted.length > 0 ? Number(counted[0].total) : 0;
      if (Number.isFinite(total) && total > PDF_MAX_ROWS) {
        return NextResponse.json(
          { error: pdfRowLimitMessage(total), total, maxRows: PDF_MAX_ROWS },
          { status: 400 },
        );
      }

      const rows = (await reportRowsQuery(
        dateFrom,
        dateTo,
        status,
        employeeId,
        clientId,
        null,
        null,
      )) as Array<Record<string, unknown>>;
      const reportRows = rows.map(normalizeReportRow);
      const labels = await loadFilterLabels(employeeId, clientId);
      const pdf = buildReportPdf({ filters, rows: reportRows, labels });

      return new NextResponse(Buffer.from(pdf), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="${reportPdfFileName(filters)}"`,
          'Content-Length': String(pdf.byteLength),
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const rows = (await reportRowsQuery(
      dateFrom,
      dateTo,
      status,
      employeeId,
      clientId,
      null,
      null,
    )) as Array<Record<string, unknown>>;
    const reportRows = rows.map(normalizeReportRow);
    const body = toCsv(REPORT_CSV_HEADERS, reportRows.map(reportRowCsvValues));

    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${reportCsvFileName(dateFrom, dateTo)}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[admin/reports/export] GET error:', err);
    return NextResponse.json({ error: 'Failed to export the service report' }, { status: 500 });
  }
}
