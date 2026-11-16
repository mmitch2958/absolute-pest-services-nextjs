# Offline job logs (STE-540 P9)

The field portal can now keep a job log on the technician's device when the
office cannot be reached, and send it later without creating a duplicate.

This is the foundation slice. It covers the local store, the retry queue, the
sync endpoint and the form wiring. Photo capture and offline history are the
next slice (P10).

## What happens on the device

1. The technician submits the form.
2. If the browser reports that it is offline, or the request fails before it
   reaches the server, the job log is validated and written to IndexedDB
   (`aps-field-offline` / `job_logs`).
3. The form shows "Saved on this device". The job log appears in the banner on
   the Log Job screen with a **Send now** button.
4. The browser `online` event triggers a sync automatically. A manual send is
   also available.
5. The queue is sent in batches of at most 20 entries to `POST /api/field/sync`.
6. The server answers per entry: `created`, `duplicate` or `failed`.
   `created` and `duplicate` are removed from the device. `failed` stays, with
   the server's message, and is retried later with backoff (5s, 10s, 20s …
   capped at five minutes).

A server rejection (validation, authorization) is never queued, because
retrying it cannot succeed. A network failure is always queued.

## Record shape

```json
{
  "localId": "3f1b2c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
  "createdAt": "2026-11-16T11:00:00.000Z",
  "status": "pending",
  "attempts": 0,
  "lastAttemptAt": null,
  "lastError": null,
  "payload": { "customerName": "...", "jobDate": "2026-11-15", "amount": "200.00", "...": "..." }
}
```

`localId` is generated on the device (`crypto.randomUUID()` with a fallback).
It is the idempotency key for the whole flow.

## Endpoint

`POST /api/field/sync` — field session required.

```json
{
  "entries": [
    { "localId": "...", "clientCreatedAt": "...", "payload": { "...": "..." } }
  ]
}
```

Response (HTTP 200 even when some entries fail, so one bad record cannot block
the batch):

```json
{
  "success": true,
  "serverTime": "2026-11-16T12:00:00.000Z",
  "results": [
    { "localId": "...", "status": "created", "id": 91 },
    { "localId": "...", "status": "duplicate", "id": 88 },
    { "localId": "...", "status": "failed", "message": "Enter the amount charged, for example 200.00." }
  ]
}
```

- 400: malformed body, empty batch, or more than 20 entries.
- 401: no field session.
- 500: unexpected server failure (the device keeps the batch and retries).

## Dedupe and clock skew

- Entries are scoped to the technician who wrote them. On a shared tablet a
  second technician does not see or send the first one's queue, so work is
  never filed under the wrong employee. Those logs wait on the device until
  their owner signs in again.
- Existing rows for the same technician and `local_id` are reported as
  `duplicate` and are not inserted again.
- The insert itself is guarded with `WHERE NOT EXISTS (...)`, so a repeated
  send from two tabs or a retry after a lost response does not create a second
  job log.
- A created entry sends the same office email and SMS as the live field
  endpoint. Delivery failure is logged and never fails the sync, because the
  job log is already saved.
- `client_created_at` is stored from the device. `server_received_at` is
  always the server clock.
- If the device clock is more than 48 hours from the server, in either
  direction, the row is written with `needs_admin_review = true`. A missing or
  unreadable device timestamp is also flagged.

The guard closes the common race but is not a hard database guarantee. A
unique index on `(employee_id, local_id)` would make it airtight; that is a
schema migration and needs Mike's approval, so it is not part of this slice.

## Validation

The same function validates on the device and again on the server
(`validateJobLogDraft` in `src/lib/offline-queue.ts`):

- customer name, site location, serviced area and work performed are required
  and length limited;
- the job date must be a real calendar day in `YYYY-MM-DD`;
- the amount must be a real number between 0 and 1,000,000 with at most two
  decimals — an empty amount is refused instead of defaulting to `200.00`;
- a new customer requires an address.

Client resolution (match by name, create a prospect when there is no match)
uses the same rule as the live field endpoint, in
`src/lib/job-log-client.ts`.

## Browser support

IndexedDB is required. When it is unavailable (private mode with storage
disabled, very old browser), the online submit path still works and the queue
functions return empty instead of throwing. In that state a network failure
shows the normal error, because the device cannot keep the log.

## Manual test steps (need a browser or Replit)

1. Sign in to `/field/log` as a technician.
2. Turn off the network (DevTools → Network → Offline).
3. Submit a job log. Expect "Saved on this device".
4. Turn the network back on. Expect the banner to count 1 and then clear after
   **Send now** or the automatic sync.
5. In `/field/history`, confirm exactly one new row for that job.
6. Repeat step 3 and re-submit while online to confirm the online path is
   unchanged.

## Configuration

No new environment variables. Uses the existing `SESSION_SECRET`,
`DATABASE_URL` and staff email/SMS settings.

## Remaining gaps

- No service worker or cached app shell. The page must already be open to keep
  working offline; opening `/field/log` with no connection still fails.
- Photos and offline history are P10.
- No Background Sync API integration; sync runs on the `online` event, on
  mount and on the manual button.
- No admin screen that filters `needs_admin_review` rows yet; admins see the
  flag in the data only.
- No editing or deleting a queued record from the device, and no conflict
  handling if the same job log is edited elsewhere.
