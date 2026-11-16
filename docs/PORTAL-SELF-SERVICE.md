# Customer Portal — Self-Service Pages (STE-540 P7)

This slice adds the customer-facing side of the portal on top of the
invitation-only account foundation from P6. It is stacked on the P6 branch until
PR #6 merges, then it retargets to `main` with the same diff.

## What a customer can do

| Page | URL | Backing API |
| --- | --- | --- |
| Sign in | `/portal/login` | `POST /api/portal/auth/login` |
| Dashboard | `/portal` | server loaders (`src/lib/portal-data.ts`) |
| Appointments | `/portal/appointments` | `GET /api/portal/appointments` |
| New appointment | `/portal/appointments/new` | `POST /api/portal/appointments` |
| Service requests | `/portal/service-requests` | `GET/POST /api/portal/service-requests` |
| Invoices | `/portal/invoices` | `GET /api/portal/invoices` |
| Invoice detail | `/portal/invoices/:id` | `GET /api/portal/invoices/:id` |
| Profile | `/portal/profile` | `GET/PUT /api/portal/profile` |

All portal pages send `robots: noindex, nofollow`. The customer area is not
linked from the public navigation; the office gives customers the address and
their one-time password.

## Rules that matter

- **One day ahead.** An appointment request must be for tomorrow or later in
  `America/New_York`, not the server's local midnight. The date input starts at
  the same minimum, and the API refuses anything earlier with a field-level
  message.
- **Data scoping.** Every query uses the signed-in account's `clientId`
  (and `userId` for the request tables). No route accepts a client id. Invoice
  detail returns 404 for an invoice that belongs to another client.
- **Invoice visibility.** `draft` and `void` invoices are never listed or opened.
  Opening a `sent` invoice moves it to `viewed` once, writes `viewed_at` and one
  `invoice_status_logs` row (`actor = customer`), and is written conditionally so
  two tabs cannot double-log.
- **Service requests** are stored in `service_requests` with the account link and
  mirrored into `contact_submissions`, because the current admin "Service
  Requests" screen reads `contact_submissions`. The mirror is a compatibility
  bridge, not a second source of truth.
- **Duplicate warning.** A customer who already has a `pending` or `scheduled`
  request for the same service at the same address still gets the request
  through, with a warning that the office will combine them.
- **Office notification.** New appointment and service requests email the office
  through the existing `sendContactFormNotification` sender. Sends are
  fire-and-forget: a mail failure never rejects the customer's request.
- **Profile edits** update the `users` row only. The linked client record keeps
  the billing name, email, phone and service address; the page tells the
  customer to call the office for those changes.

## Configuration

No new environment variables. Requires what P6 already requires:

- `SESSION_SECRET` (32+ characters) for the portal cookie.
- `DATABASE_URL` for the Neon connection.
- `SENDGRID_API_KEY` (optional) for office notifications; without it the request
  is still stored and no email is sent.

No schema change and no migration. The tables used (`inspection_schedules`,
`service_requests`, `invoices`, `invoice_line_items`, `invoice_status_logs`,
`users`, `clients`, `contact_submissions`) already exist.

## Checks

- `node --import tsx --test scripts/portal-requests.test.ts` — 24 cases covering
  the time-zone one-day rule, DST and month boundaries, appointment/service
  request validation, duplicate detection, invoice visibility/sort/balance,
  profile validation and display helpers.
- Full repository `tsc --noEmit` passes with the installed dependency tree.
- `esbuild` parse check over every new/changed source file.

Not run on this host: `npm ci`, `next build`, a browser pass and a live sign-in.
The lockfile still resolves packages to `package-firewall.replit.internal`
(REC STE-319), so Replit or CI must run those. Manual checks for that environment:

1. Create a portal account from `/admin/settings/portal`, sign in at
   `/portal/login`, confirm the dashboard totals match the admin views.
2. Request an appointment for today (must be refused) and for tomorrow (must be
   accepted and appear in `/admin/inspections`).
3. Submit a service request and confirm it appears in `/admin` service requests
   and the office receives the email.
4. Open a `sent` invoice: status becomes `viewed`, and the admin invoice detail
   shows one status-log row.
5. Change a profile field, reload, confirm the new value.
6. Sign out, then open `/portal` directly and confirm the redirect to
   `/portal/login`.

## Remaining gaps

- No customer password reset or change-password screen (P7 keeps the office
  workflow from P6).
- No online payment. Invoices show a "call the office" instruction; APS has no
  payment gateway wired in.
- No invoice PDF generation when `pdf_url` is empty; the link only appears when a
  PDF already exists.
- Global sign-in throttle is per process; a shared limiter is still required
  before production exposure (same note as P6).
- Appointment requests cover inspections only, matching the legacy portal; there
  is no technician self-scheduling.
- The admin "Service Requests" screen still reads `contact_submissions` only, so
  the portal mirror is what makes those requests visible there.
