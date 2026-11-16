# APS porting integration branch — review guide

- Branch: `codex/STE-586-integration`
- Base: `main` @ `77522cfbf2f96afe0f1ef91cfc3ebf3519abf712`
- Purpose: combine the ten porting slices (STE-540 P1–P10) into one branch that can actually be
  built, reviewed and pulled by Replit. The ten individual PRs each branch from the same baseline,
  so they cannot be merged independently without conflict.

## Merge order and what each slice adds

| Order | Source branch | Merge commit | Adds |
|---|---|---|---|
| 1 | `codex/STE-540-p1-session-failfast` | `c5efe8a` | `SESSION_SECRET` fail-fast guard (`src/lib/session-secret.ts`, wired into all three session modules) |
| 2 | `codex/STE-540-p2-joblog-validation` | `9fa8c00` | `src/lib/job-log-validation.ts`; explicit amount required, job dates normalized/rejected, field + admin routes wired |
| 3 | `codex/STE-540-p3-joblog-list` | `6e22395` | Admin job-log list: combined filters, true total count, paging past `LIMIT 200` |
| 4 | `codex/STE-540-p4-reminder-delivery` | `00f4b39` | Real appointment-reminder and review-request delivery (email/SMS senders, ET send window, opt-outs, `DRY_RUN`) |
| 5 | `codex/STE-540-p5-reminder-admin` | `53fee52` | Admin reminders/reviews pages and APIs: settings, delivery log, send-now, opt-outs |
| 6 | `codex/STE-540-p6-portal-foundation` | `ee49739` | Invitation-only customer accounts (portal session, login/logout/me, admin provisioning, `clients.user_id` link) |
| 7 | `codex/STE-540-p7-portal-pages` | `2b76866` | `app/portal/*`: dashboard, appointments, service requests, invoices, profile (mobile-first) |
| 8 | `codex/STE-540-p8-invoice-lifecycle` | `b5f9dc3` | Invoice state machine enforcement (409 on invalid transition) + server-side PDF |
| 9 | `codex/STE-540-p9-offline-foundation` | `ca06d3f` | Offline job-log queue, idempotent `POST /api/field/sync`, field reference endpoints, offline banner |
| 10 | `codex/STE-540-p10-offline-photos-history` | `7ca5f99` | Offline photo capture/compression/queued upload, cached job history with pending badge |
| — | resolution commit | `defb952` | Conflicts resolved after the merges (see below) |

Total: 105 files changed, +15,388 / −322 against `77522cf`, including 15 new `scripts/*.test.ts`
files and 5 new documents under `docs/`.

## Conflicts found and how they were resolved

1. **`package.json` (every merge).** Each slice appended its own `test:*` script. Resolved by union:
   all fifteen test scripts are present. No dependency or build configuration was changed beyond
   what the individual slices already declared.
2. **`src/components/admin/AdminNav.tsx` (P5 vs P6).** Both added a navigation item and an icon.
   Resolved by keeping both: `Reminders` (`/admin/settings/reminders`) and `Portal accounts`
   (`/admin/settings/portal`), with both `Bell` and `UserRound` icons imported.
3. **`app/api/field/job-logs/route.ts` (P2 validation vs P10 photos).** Both added imports at the
   same location. Resolved by keeping both import groups; the POST body keeps P2 validation and the
   GET/list path keeps P10 photo serialization.
4. **`app/field/log/page.tsx` (P9 reset handler vs P2 amount rule).** This was a real
   cross-slice defect, not a text conflict: P9 introduced `resetForm()`, which cleared the form but
   re-set the amount to `'200.00'`, undoing P2's "explicit amount" rule after the first submission.
   Resolution adopts `resetForm()` (it also revokes photo preview URLs and clears photo drafts, which
   P2 alone did not) and changes the reset amount to `''`. Without this branch the defect would have
   reached `main` when both PRs merged.

## Verification performed

| Check | Result |
|---|---|
| Conflict-marker scan across the tree | none remaining |
| TypeScript/TSX parse of all 99 changed files (TypeScript 5, `transpileModule` with diagnostics) | 0 syntax errors |
| `package.json` JSON validity | valid; 15 `test:*` scripts present |
| `npm ci` in this OpenClaw checkout | **not possible** — `package-lock.json` resolves every package through `http://package-firewall.replit.internal/...`, which only exists inside Replit (`EALLOWREMOTE`) |
| `tsc --noEmit`, `next build`, `node --import tsx --test scripts/*.test.ts` | **not run here** for the same reason (no installable dependency tree, no `tsx`) |

So this branch is a syntax-level and merge-level verification, not a type-check or build
verification. That gate belongs to Replit (which can install from its own firewall) or to a runner
with public-registry access. The individual PR descriptions carry each slice's intended tests; those
tests still need one real execution against this combined SHA.

## Known integration risks to check on first real build

1. **Database columns.** Portal (`clients.user_id`), offline (`job_logs.local_id`,
   `client_created_at`, `server_received_at`, `needs_admin_review`), photos (`job_log_photos`) and
   reminder tables must exist in the target database. No migration is included; per the handoff, DDL
   needs Mike's approval.
2. **Storage for offline photos.** `src/lib/photo-rules.ts` and `job-photo-storage.ts` need a
   configured object-storage/App Storage target before photo sync can work outside tests.
3. **Provider configuration.** Reminder delivery needs the existing SendGrid/nodemailer and Twilio
   credentials; SMS should remain off by default until cost/consent is confirmed.
4. **Portal + admin session cookies.** Two iron-session cookies now coexist; confirm no name
   collision and that `/admin/*` still redirects correctly for a portal-only session.
5. **Field offline + validation ordering.** Offline queue replay goes through
   `POST /api/field/sync`; confirm the sync path applies the same P2 amount/date validation as the
   online POST, and that a queued entry with a blank amount is rejected with a visible message
   rather than dropped silently.

## Next slice

P11 (admin reporting with CSV export) is the last feature slice in the porting plan and is not
included here.
