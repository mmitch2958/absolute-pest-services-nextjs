/**
 * Database helpers for job-log photos (STE-540 P10).
 *
 * The photo rows are small; the bytes live in App Storage. Every query is
 * scoped by the log id, and the field routes additionally check that the log
 * belongs to the signed-in technician.
 */

import { sql } from '@/lib/db';

export interface JobLogOwnerRow {
  id: number;
  employee_id: number | null;
  customer_name: string | null;
}

export async function findJobLogOwner(logId: number): Promise<JobLogOwnerRow | null> {
  if (!Number.isInteger(logId) || logId <= 0) return null;
  const rows = (await sql`
    SELECT id, employee_id, customer_name
    FROM job_logs
    WHERE id = ${logId}
    LIMIT 1
  `) as JobLogOwnerRow[];
  return rows[0] ?? null;
}

export interface PhotoRowDb {
  id: number;
  job_log_id: number;
  url: string;
  caption: string | null;
  uploaded_at: string | Date;
}

export async function listPhotosForLog(logId: number): Promise<PhotoRowDb[]> {
  if (!Number.isInteger(logId) || logId <= 0) return [];
  return (await sql`
    SELECT id, job_log_id, url, caption, uploaded_at
    FROM job_log_photos
    WHERE job_log_id = ${logId}
    ORDER BY uploaded_at ASC, id ASC
  `) as PhotoRowDb[];
}

/** One query for a page of job logs, so the history screen does not fan out. */
export async function listPhotosForLogs(
  logIds: number[],
): Promise<Map<number, PhotoRowDb[]>> {
  const map = new Map<number, PhotoRowDb[]>();
  const ids = logIds.filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return map;

  const rows = (await sql`
    SELECT id, job_log_id, url, caption, uploaded_at
    FROM job_log_photos
    WHERE job_log_id = ANY(${ids}::int[])
    ORDER BY uploaded_at ASC, id ASC
  `) as PhotoRowDb[];

  for (const row of rows) {
    const list = map.get(row.job_log_id) ?? [];
    list.push(row);
    map.set(row.job_log_id, list);
  }
  return map;
}

export async function findPhotoByUrl(logId: number, url: string): Promise<PhotoRowDb | null> {
  const rows = (await sql`
    SELECT id, job_log_id, url, caption, uploaded_at
    FROM job_log_photos
    WHERE job_log_id = ${logId} AND url = ${url}
    LIMIT 1
  `) as PhotoRowDb[];
  return rows[0] ?? null;
}

export async function countPhotosForLog(logId: number): Promise<number> {
  const rows = (await sql`
    SELECT COUNT(*)::int AS count
    FROM job_log_photos
    WHERE job_log_id = ${logId}
  `) as Array<{ count: number }>;
  return rows[0]?.count ?? 0;
}

export async function insertPhoto(options: {
  jobLogId: number;
  url: string;
  caption: string | null;
}): Promise<PhotoRowDb> {
  const rows = (await sql`
    INSERT INTO job_log_photos (job_log_id, url, caption, uploaded_at)
    VALUES (${options.jobLogId}, ${options.url}, ${options.caption}, NOW())
    RETURNING id, job_log_id, url, caption, uploaded_at
  `) as PhotoRowDb[];
  return rows[0];
}

export async function deletePhoto(photoId: number, logId: number): Promise<boolean> {
  const rows = (await sql`
    DELETE FROM job_log_photos
    WHERE id = ${photoId} AND job_log_id = ${logId}
    RETURNING id
  `) as Array<{ id: number }>;
  return rows.length > 0;
}
