# Invoice lifecycle and PDF

Status: implementation note for the STE-540 porting slice P8. Nothing here is
deployed; Replit owns pulling and publishing.

## Status rules

Invoices move through the SC-INV-001 state machine in
`src/lib/invoice-lifecycle.ts`:

| From | Allowed next |
|---|---|
| `draft` | `sent`, `void` |
| `sent` | `viewed`, `overdue`, `paid`, `void` |
| `viewed` | `overdue`, `paid`, `void` |
| `overdue` | `paid`, `void` |
| `paid` | — terminal |
| `void` | — terminal |

`PATCH /api/admin/invoices/:id` enforces the table and answers:

| Case | Status | Code |
|---|---|---|
| Unknown target status | 400 | `INVALID_STATUS` |
| Transition not in the table | 409 | `INVALID_TRANSITION` |
| Void without a reason of 3+ characters | 400 | `MISSING_VOID_REASON` |
| Payment amount not a number, or negative | 400 | `INVALID_PAYMENT_AMOUNT` |
| Payment amount above the invoice total | 400 | `PAYMENT_EXCEEDS_TOTAL` |
| Someone else changed the status first | 409 | `STATUS_CONFLICT` |

Requesting the status an invoice already has is a no-op success, so a double
click or a retried request does not write a second audit row.

The server, not the browser, writes the timestamps:

- `draft → sent` sets `sent_at` if it is still null.
- `sent → viewed` sets `viewed_at` if it is still null.
- `→ paid` sets `paid_at` if it is still null.

`COALESCE` keeps the first time an invoice entered a status. Client-supplied
`sent_at` and `paid_at` are no longer accepted by the PATCH route.

Each real status change writes one `invoice_status_logs` row with
`actor = admin:<userId>` and a short note. The customer view (`customer`) and
the overdue cron (`system`) already wrote their own rows.

## Overdue job

`server/cron.ts` now scans `sent` **and** `viewed` invoices whose `due_date`
has passed. The update is conditional on the status that was read, so an admin
change during the run is never overwritten; skipped rows are logged.

## PDF

`src/lib/invoice-pdf.ts` builds the PDF on the server with the built-in
Helvetica fonts. There is no new dependency, no stored file and no `pdf_url`
to keep in sync.

- `GET /api/admin/invoices/:id/pdf` — admin session required, `inline` PDF.
- `GET /api/invoice/:token/pdf` — the same unguessable `view_token` as the
  public invoice page. Downloading does **not** mark the invoice viewed.

Both responses are `Cache-Control: private, no-store`. Long invoices paginate,
repeat the table header and keep the totals block whole.

## Checks

```bash
npm run test:invoices
```

Covers every status pair (allowed, refused, same-status retry), timestamp
assignment, void and payment validation, PDF structure and xref offsets,
escaping, pagination, text measurement and formatting helpers.

## Remaining gaps

- No partial-payment ledger: an invoice is `paid` or it is not, and
  `payment_amount` is a single value. Split payments need a table and Mike's
  approval.
- No customer-facing "download PDF" email attachment; the email still links to
  the invoice page, which now offers the PDF.
- The PDF uses the built-in fonts, so it has no logo image. Adding the wordmark
  would mean embedding an image object.
- Deletion of invoices is still not supported; `void` remains the way to
  cancel one.
