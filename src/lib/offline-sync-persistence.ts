import type { NormalizedJobLog } from './offline-queue';
import type { QueryTag } from './job-log-client';

export type OfflineJobLogSaveResult =
  | { status: 'created'; id: number }
  | { status: 'duplicate'; id: number };

export async function saveOfflineJobLog(
  query: QueryTag,
  employeeId: number,
  localId: string,
  clientId: number | null,
  payload: NormalizedJobLog,
  clientCreatedAt: string,
  needsReview: boolean,
): Promise<OfflineJobLogSaveResult> {
  const [existing] = await query`
    SELECT id FROM job_logs
    WHERE employee_id = ${employeeId} AND local_id = ${localId}
    LIMIT 1
  `;
  if (existing) {
    return { status: 'duplicate', id: Number(existing.id) };
  }

  const [sequence] = await query`
    SELECT nextval(pg_get_serial_sequence('job_logs', 'id'))::integer AS id
  `;
  const jobLogId = Number(sequence?.id);
  if (!Number.isSafeInteger(jobLogId) || jobLogId <= 0) {
    throw new Error('Could not allocate a job-log id');
  }

  const materials = payload.materials ? JSON.stringify(payload.materials) : null;
  const clientIdValue = clientId == null ? '' : String(clientId);
  const serviceRateIdValue =
    payload.serviceRateId == null ? '' : String(payload.serviceRateId);
  const siteAddressValue = payload.siteAddress ?? '';
  const materialsValue = materials ?? '';

  await query`
    INSERT INTO job_logs (
      id, employee_id, customer_name, client_id, site_location, site_address,
      serviced_area, work_performed, job_date, status, service_rate_id,
      amount, materials, local_id, client_created_at, server_received_at,
      needs_admin_review, created_at
    )
    SELECT
      ${jobLogId}, ${employeeId}, ${payload.customerName},
      NULLIF(${clientIdValue}, '')::integer,
      ${payload.siteLocation}, NULLIF(${siteAddressValue}, ''),
      ${payload.servicedArea}, ${payload.workPerformed},
      ${payload.jobDate}::timestamptz, 'completed',
      NULLIF(${serviceRateIdValue}, '')::integer, ${payload.amount},
      NULLIF(${materialsValue}, '')::jsonb, ${localId},
      ${clientCreatedAt}::timestamptz, NOW(), ${needsReview}, NOW()
    WHERE NOT EXISTS (
      SELECT 1 FROM job_logs
      WHERE employee_id = ${employeeId} AND local_id = ${localId}
    )
  `;

  // A normal SELECT verifies our committed insert without relying on RETURNING.
  // The NOT EXISTS guard is best-effort under concurrency; a unique index would
  // be needed to make simultaneous requests with the same local id atomic.
  const [created] = await query`
    SELECT id FROM job_logs
    WHERE id = ${jobLogId} AND employee_id = ${employeeId} AND local_id = ${localId}
    LIMIT 1
  `;
  if (created) {
    return { status: 'created', id: Number(created.id) };
  }

  const [duplicate] = await query`
    SELECT id FROM job_logs
    WHERE employee_id = ${employeeId} AND local_id = ${localId}
    LIMIT 1
  `;
  if (duplicate) {
    return { status: 'duplicate', id: Number(duplicate.id) };
  }

  throw new Error('Job log was not saved');
}
