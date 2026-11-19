/**
 * The report row query, shared by the JSON/CSV endpoint and the export
 * endpoint (STE-587 P11).
 *
 * Both endpoints must return the same rows for the same filters, otherwise a
 * downloaded file disagrees with the summary on screen. Keeping one query here
 * is what makes that true by construction.
 *
 * `limit` and `offset` are passed as nullable parameters: Postgres treats
 * `LIMIT NULL` / `OFFSET NULL` as "no limit", so a full export reuses the exact
 * same SQL as a paged screen read.
 */
import { sql } from './db';

export const reportRowsQuery = (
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
 * Number of visits matching the filters, before any limit.
 *
 * Separate from the row query so a PDF export can refuse an oversized range
 * without loading the rows first.
 */
export const reportCountQuery = (
  dateFrom: string | null,
  dateTo: string | null,
  status: string | null,
  employeeId: number | null,
  clientId: number | null,
) => sql`
  SELECT COUNT(*)::int AS total
  FROM job_logs jl
  WHERE (${dateFrom}::date IS NULL OR DATE(jl.job_date) >= ${dateFrom}::date)
    AND (${dateTo}::date IS NULL OR DATE(jl.job_date) <= ${dateTo}::date)
    AND (${status}::text IS NULL OR jl.status = ${status})
    AND (${employeeId}::int IS NULL OR jl.employee_id = ${employeeId}::int)
    AND (${clientId}::int IS NULL OR jl.client_id = ${clientId}::int)
`;
