# Offline Photos and Job History (STE-540 P10)

Status: implemented on `codex/STE-540-p10-offline-photos-history`, stacked on P9
(offline job-log queue). Legacy comparison: `client/src/lib/offline-queue.ts`
(photo blobs + compression), `client/src/lib/sync-engine.ts` (photo phase),
`client/src/pages/field-history.tsx` and `app/field/history/page.tsx`.

## What this slice adds

1. **Photos on a job log** — up to five per log, stored in the existing
   `job_log_photos` table and in App Storage. Captions are optional.
2. **Photos survive a dead zone** — a photo chosen while offline is compressed,
   stored in IndexedDB and uploaded after the job log reaches the office.
3. **A saved history copy** — the technician history screen keeps the last
   accepted list (including photo thumbnails) on the device and shows it with a
   "Saved copy from …" banner when the office cannot be reached.
4. **Office visibility** — the admin job-log row shows the attached photos.

Nothing in this slice changes the public site, scheduling, invoicing or the
existing online job-log endpoint.

## Storage decision

Photos use the **same Replit App Storage bucket the blog images already use**,
under a `job-log-photos/` prefix. No new provider, credential or bucket is
required. `PHOTO_STORAGE_BUCKET_ID` exists only if photos should live in a
different bucket later; when it is unset the code falls back to
`BLOG_IMAGE_BUCKET_ID`.

The bytes never pass through the browser to a third party: the field form posts
the compressed file to our own route, the route writes it to storage, and the
browser reads it back from `/api/job-photos/<logId>/<photoId>.<ext>`.

This replaces the Cloudinary plan in `docs/photo-attachments-architecture.md`.
That document was written for the Express app; Cloudinary is not installed and
no Cloudinary credential exists in this repository.

## Routes

| Method | Route | Who | Purpose |
| --- | --- | --- | --- |
| POST | `/api/field/job-logs/:id/photos` | field session, own log | upload one photo (multipart `file`, `localId`, optional `caption`) |
| GET | `/api/field/job-logs/:id/photos` | field session, own log | list photos and the remaining count |
| DELETE | `/api/field/job-logs/:id/photos/:photoId` | field session, own log | remove the photo record |
| GET | `/api/admin/job-logs/:id/photos` | admin session | office view |
| GET | `/api/job-photos/:logId/:file` | field session (own log) or admin | image bytes |

Field access is checked on every call: the log's `employee_id` must match the
signed-in technician. An office session may read any log's photos.

## Idempotency

The stored object name is derived from the log id and the photo's device id:

```
job-log-photos/<jobLogId>/<photoLocalId>.<ext>
```

A retried upload replaces the same object, and the route returns the existing
row instead of adding a sixth photo. This is why the offline queue is safe to
replay after a timeout. No uniqueness migration is needed.

`.jpeg` and `.jpg` normalize to `jpg`, so the name cannot change between the
browser check and the server.

## Limits

- 5 photos per job log (`job_log_photos` has no unique constraint; the count is
  checked in the route and again by the pure rules on the device).
- 5 MB per photo after compression.
- JPG, PNG, WEBP, HEIC/HEIF.
- Caption: 200 characters, trimmed, empty becomes `null`.

The browser compresses to a 1600 px long edge at JPEG quality 0.82 before the
file is stored on the device. That keeps a phone photo around 200–600 KB in
local storage instead of several megabytes.

## Offline flow

1. The technician picks photos. Each is validated (type, size, count) and
   compressed immediately, so the queue holds the small version.
2. Submitting while offline queues the job log (P9) **and** its photos. Photos
   are linked by the log's device id (`jobLocalId`).
3. When the log is accepted, `/api/field/sync` returns the office id. The P9
   sync engine calls `onSaved(localId, serverId)`, and the photo queue records
   `serverJobLogId` on each waiting photo.
4. The next sync pass uploads the photos, in batches of five, and removes each
   one from the device after the office confirms the URL.
5. A failed photo keeps its retry counter and error, with 5 s → 5 min backoff.
   A permanent refusal (400/422/404) is not retried in the same run.

A photo whose log id is still unknown is never uploaded; it waits for the log.
A shortage of connection never discards the job log or the photo.

## Offline history flow

1. A successful `GET /api/field/job-logs` writes a trimmed copy to IndexedDB
   (the fields the screen renders plus photo URLs, 50 records maximum).
2. If the request fails or the device is offline, the screen shows that copy
   with `Saved copy from <time>`.
3. Photos still render from `/api/job-photos/...`; when the device is offline
   the browser may serve them from its HTTP cache (`private, max-age=3600`).

The copy is replaced on every successful load, so it cannot drift permanently.

## Configuration

| Variable | Required | Meaning |
| --- | --- | --- |
| `SESSION_SECRET` | already required | field and admin sessions |
| `BLOG_IMAGE_BUCKET_ID` | already set in production | storage bucket (reused) |
| `PHOTO_STORAGE_BUCKET_ID` | optional | separate bucket for job photos |
| `DATABASE_URL` | already required | `job_log_photos` and `job_logs` |

No schema change, migration, dependency or build-config change. The
`job_log_photos` table and the `job_logs` offline columns already exist in
`shared/schema.ts`.

## Checks

```
npm run test:photos
```

31 tests: upload rules, captions, object naming, URL round-trip, photo queue
states and backoff, employee scoping, server-id attachment, the photo sync
engine (success, refusal, network failure, permanent refusal, unreadable store)
and the history cache rules.

Existing suite kept green: `npm run test:offline` (26 tests).

Full `tsc --noEmit` and `next build` are run in a scratch copy with a
public-registry install, because this checkout's lockfile resolves packages to
`package-firewall.replit.internal` (REC STE-319).

## Manual checks for Replit or CI

1. Sign in as a technician, log a job with two photos; confirm both appear in
   My Job History and in the admin job-log row.
2. Open one photo URL directly; confirm it loads for the owner and for an admin.
3. Remove a photo; confirm the row disappears from both screens.
4. Go offline (DevTools → Network → Offline), log a job with a photo; confirm
   the "Saved on this device" screen. Return online; confirm the job and photo
   both arrive once.
5. Reload the history screen while offline; confirm the saved copy banner and
   that thumbnails still render from the browser cache.
6. Try a sixth photo; confirm the message and that nothing is uploaded.
7. Try a 6 MB photo; confirm the size message.

## Remaining gaps

- Deleting a photo removes the database row but not the stored object. Object
  cleanup needs a storage lifecycle rule or a background job.
- No customer/portal view of job photos yet.
- No service-report PDF embedding of photos (P9/P8 leftovers; the PDF writer is
  text-only).
- The history copy is per browser profile, not per device account; clearing
  site data removes it.
- No Background Sync API: the queue drains on `online` and on the manual
  "Send now" button, and only while the app is open.
- No admin screen to review `needs_admin_review` rows or reorder photos.
