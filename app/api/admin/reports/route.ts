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
  type ReportRow,
} from '@/lib/reports';

async function requireAdmin() {
  const session = await getAdminSession();
  if (!session.userId || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

/** Invoice totals are aggregated per job log; voided invoices are excluded. */
const reportRowsQuery = (
  dateFrom: string | null,
  dateTo: string | null,
  status: string | null,
  employeeId: number | null,
  clientId: number | null,
  limit: number | null,
  offset: number | null,
) => sql`
  SELECT
    jl.id,
    jl.job_date,
    jl.customer_name,
    c.name AS client_name,
    fe.name AS employee_name,
    jl.site_location,
    jl.serviced_area,
    jl.status,
    jl.amount,
    COALESCE(inv.invoiced_total, 0) AS invoiced_total,
    COALESCE(inv.paid_total, 0) AS paid_total,
    COUNT(*) OVER() AS _total,
    COALESCE(SUM(COALESCE(jl.amount, 0)) OVER(), 0) AS _job_amount,
    COALESCE(SUM(COALESCE(inv.invoiced_total, 0)) OVER(), 0) AS _invoiced_total,
    COALESCE(SUM(COALESCE(inv.paid_total, 0)) OVER(), 0) AS _paid_total
  FROM job_logs jl
  LEFT JOIN clients c ON c.id = jl.client_id
  LEFT JOIN field_employees fe ON fe.id = jl.employee_id
  LEFT JOIN (
    SELECT
      job_log_id,
      SUM(CASE WHEN status <> 'void' THEN total ELSE 0 END) AS invoiced_total,
      SUM(CASE WHEN status = 'paid' THEN total ELSE 0 END) AS paid_total
    FROM invoices
    WHERE job_log_id IS NOT NULL
    GROUP BY job_log_id
  ) inv ON inv.job_log_id = jl.id
  WHERE (${dateFrom}::date IS NULL OR DATE(jl.job_date) >= ${dateFrom}::date)
    AND (${dateTo}::date IS NULL OR DATE(jl.job_date) <= ${dateTo}::date)
    AND (${status}::text IS NULL OR jl.status = ${status})
    AND (${employeeId}::int IS NULL OR jl.employee_id = ${employeeId}::int)
    AND (${clientId}::int IS NULL OR jl.client_id = ${clientId}::int)
  ORDER BY jl.job_date DESC, jl.id DESC
  LIMIT ${limit}::int OFFSET ${offset}::int
`;

/**
 * GET /api/admin/reports
 *
 * Filters: `dateFrom`, `dateTo` (inclusive `YYYY-MM-DD`), `status`,
 * `employeeId`, `clientId`, `page`, `limit`. All filters combine.
 *
 * `format=csv` returns the whole filtered set as a spreadsheet download; the
 * default JSON response returns one page plus totals for the filtered set.
 */
export async function GET(request: NextRequest) {
  const authError = await requireAdmin();
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);

    let filters;
    try {
      filters = parseReportFilters({
        dateFrom: searchParams.get('dateFrom'),
        dateTo: searchParams.get('dateTo'),
        status: searchParams.get('status'),
        employeeId: searchParams.get('employeeId'),
        clientId: searchParams.get('clientId'),
        page: searchParams.get('page'),
        limit: searchParams.get('limit'),
      });
    } catch (err) {
      if (isJobLogFilterError(err)) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      throw err;
    }

    const { dateFrom, dateTo, status, employeeId, clientId, page, limit, offset } = filters;
    const wantsCsv = searchParams.get('format') === 'csv';

    // LIMIT NULL / OFFSET NULL is a no-op in Postgres, so the CSV path reuses
    // the exact same SQL as the paged path.
    const rows = (await reportRowsQuery(
      dateFrom,
      dateTo,
      status,
      employeeId,
      clientId,
      wantsCsv ? null : limit,
      wantsCsv ? null : offset,
    )) as Array<Record<string, unknown>>;

    if (wantsCsv) {
      const reportRows: ReportRow[] = rows.map(normalizeReportRow);
      const body = toCsv(REPORT_CSV_HEADERS, reportRows.map(reportRowCsvValues));
      return new NextResponse(body, {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="${reportCsvFileName(dateFrom, dateTo)}"`,
          'Cache-Control': 'no-store',
        },
      });
    }

    const total = rows.length > 0 ? parseInt(String(rows[0]._total), 10) : 0;
    const reportRows = rows.map((row) => normalizeReportRow(row));

    const employees = await sql`
      SELECT id, name FROM field_employees WHERE is_active = true ORDER BY name
    `;
    const clients = await sql`
      SELECT id, name FROM clients ORDER BY name LIMIT 500
    `;

    return NextResponse.json({
      rows: reportRows,
      employees,
      clients,
      summary: {
        jobCount: total,
        jobAmount: rows.length > 0 ? String(rows[0]._job_amount ?? '0') : '0',
        invoicedTotal: rows.length > 0 ? String(rows[0]._invoiced_total ?? '0') : '0',
        paidTotal: rows.length > 0 ? String(rows[0]._paid_total ?? '0') : '0',
      },
      filters: { dateFrom, dateTo, status, employeeId, clientId },
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error('[admin/reports] GET error:', err);
    return NextResponse.json({ error: 'Failed to load reports' }, { status: 500 });
  }
}
