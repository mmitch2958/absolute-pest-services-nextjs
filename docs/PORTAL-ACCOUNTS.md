# Customer portal accounts (invitation-only)

Status: foundation slice (STE-540 P6). Customer-facing portal pages arrive in P7.

## Rules

- There is **no public registration route**. Customers cannot create an account.
- Office staff create the account from the client record in **Admin → Portal accounts**.
- Creating an account returns a **one-time temporary password** in the response. It is not
  emailed, not written to logs, and cannot be shown again.
- One portal account per client, and one client per account (ADR-003).
- Staff accounts (`role = 'admin'`) cannot sign in to the customer portal.

## Account lifecycle

1. Admin opens **Portal accounts**, searches for the client, and confirms the customer's
   name and email.
2. The server creates a `users` row with `role = 'user'` and a bcrypt password hash, then sets
   `clients.user_id` only if the client is still unlinked.
3. The admin hands the temporary password to the customer.
4. The customer signs in with email and password. The session is a separate
   `aps_portal_session` cookie; it never grants admin or technician access.
5. Unlinking (`PATCH /api/admin/clients/:id` with `portalUserId: null`) or deactivating the
   account ends access on the next request, because the linked client is re-read every time.

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/portal/auth/login` | Email + password sign-in (throttled per process) |
| POST | `/api/portal/auth/logout` | Clear the portal session |
| GET | `/api/portal/auth/me` | Current customer and linked client; `401` when signed out |
| GET | `/api/admin/portal-accounts` | List accounts with linked client (admin only) |
| POST | `/api/admin/portal-accounts` | Create an account and link it to a client (admin only) |
| PATCH | `/api/admin/clients/:id` | `portalUserId` links or unlinks an account |

## Configuration

No new environment variable and no database migration. The portal session uses the existing
`SESSION_SECRET` (must be at least 32 characters), and passwords use the existing `bcrypt`
dependency.

## Deliberate gaps in this slice

- No customer-facing pages yet (P7).
- The sign-in throttle is per server process, not shared across instances.
- A dedicated admin screen for linking an existing unlinked account, and for unlinking,
  is not built yet; the API supports both.
- NEO review and a shared rate limiter are required before the portal is exposed in production.
