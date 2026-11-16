import { NextRequest, NextResponse } from 'next/server';
import { getAdminSession } from '@/lib/admin-session';
import { sql } from '@/lib/db';
import { parseJobLogListFilters, isJobLogFilterError } from '@/lib/job-log-filters';

async function requireAdmin() {
  const session = await getAdminSession();
  if (!session.userId || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

/**
 * GET /api/admin/job-logs
 *
 * Filters: `search`, `status`, `dateFrom`, `dateTo`, `page`, `limit`.
 * All filters combine. Dates are inclusive `YYYY-MM-DD` values.
 *
 * Returns `logs`, `employees`, `summary` (count and amount total over every
 * matching row, not just the current page) and `pagination`.
 */
export async function GET(request: NextRequest) {
  const authError = await requireAdmin();
  if (authError) return authError;

  try {
    const { searchParams } = new URL(request.url);

    let filters;
    try {
      filters = parseJobLogListFilters({
        search: searchParams.get('search'),
        status: searchParams.get('status'),
        dateFrom: searchParams.get('dateFrom'),
        dateTo: searchParams.get('dateTo'),
        page: searchParams.get('page'),
        limit: searchParams.get('limit'),
      });
    } catch (err) {
      if (isJobLogFilterError(err)) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      throw err;
    }

    const { searchPattern, status, dateFrom, dateTo, page, limit, offset } = filters;

    // One query: all filters combined, window functions for the true count and
    // amount total over the whole filtered set (LIMIT applies afterwards).
    const rows = (await sql`
      SELECT
        jl.*,
        c.name AS client_name,
        fe.name AS employee_name,
        COUNT(*) OVER() AS _total,
        COALESCE(SUM(COALESCE(jl.amount, 0)) OVER(), 0) AS _total_amount
      FROM job_logs jl
      LEFT JOIN clients c ON c.id = jl.client_id
      LEFT JOIN field_employees fe ON fe.id = jl.employee_id
      WHERE (${searchPattern}::text IS NULL OR (
               jl.customer_name ILIKE ${searchPattern}
            OR jl.site_location ILIKE ${searchPattern}
            OR jl.serviced_area ILIKE ${searchPattern}
            OR jl.work_performed ILIKE ${searchPattern}
          ))
        AND (${status}::text IS NULL OR jl.status = ${status})
        AND (${dateFrom}::date IS NULL OR DATE(jl.job_date) >= ${dateFrom}::date)
        AND (${dateTo}::date IS NULL OR DATE(jl.job_date) <= ${dateTo}::date)
      ORDER BY jl.job_date DESC, jl.id DESC
      LIMIT ${limit} OFFSET ${offset}
    `) as Array<Record<string, unknown>>;

    // With no rows on the first page the filtered set is empty, so 0 is exact.
    const total = rows.length > 0 ? parseInt(String(rows[0]._total), 10) : 0;
    const totalAmount = rows.length > 0 ? String(rows[0]._total_amount ?? '0') : '0';
    const logs = rows.map(({ _total, _total_amount, ...row }) => row);

    const employees = await sql`SELECT id, name FROM field_employees WHERE is_active = true ORDER BY name`;

    return NextResponse.json({
      logs,
      employees,
      summary: { total, totalAmount },
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  } catch (err) {
    console.error('[admin/job-logs] GET error:', err);
    return NextResponse.json({ error: 'Failed to load job logs' }, { status: 500 });
  }
}
