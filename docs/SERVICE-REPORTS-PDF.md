# Service reports: PDF export and spreadsheet safety (STE-587 P11)

This slice adds a server-rendered PDF to the reports page and closes the one
security defect independent QA found in the CSV export. It builds on the report
page and CSV export already delivered on `codex/STE-587-p11-reporting`.

## What changed

| Area | Before | After |
| --- | --- | --- |
| Spreadsheet export | A free-text cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return could be executed as a formula by Excel or Google Sheets | `csvCell` prefixes an apostrophe so the cell stays text. A real number (including a negative amount) is left alone so money columns stay numeric |
| PDF | none (browser print dialog only) | `GET /api/admin/reports/export?format=pdf` returns a complete PDF 1.4 file for the whole filtered set |
| Filters | report page and CSV | the same filters and the same SQL for the PDF, so the file matches the screen |
| Report page | Export CSV | Export CSV plus Download PDF |

## Endpoint

```
GET /api/admin/reports/export?format=csv|pdf
    &dateFrom=YYYY-MM-DD&dateTo=YYYY-MM-DD
    &status=<job status>&employeeId=<id>&clientId=<id>
```

- Admin session required (`role === 'admin'`); anything else is `401`.
- `format` defaults to `csv`; any other value is `400`.
- Invalid filters answer `400` with the message the page can show.
- Both formats cover the **whole filtered set**, not one page.
- Files are generated per request and stored nowhere. Responses are
  `Cache-Control: private, no-store` and `X-Content-Type-Options: nosniff`.
- A PDF is refused with `400` when the range holds more than
  `PDF_MAX_ROWS` (5,000) visits. The message states the count and asks for a
  narrower range. CSV is not limited, because it is a much smaller
  representation of the same rows.

## PDF contents

- Business header and the covered period.
- Filter summary (period, status, technician, client when those filters are set).
- Four summary cards: visits, job value, invoiced, paid.
- A note when visits have no amount, so a total is never read as complete when
  it is not.
- Status mix.
- One table row per visit: date, technician, customer, location, status, job
  amount, invoiced, paid. Long text wraps; the table header repeats on every
  page; every page has a footer with the business contact and generation time.

The writer is dependency-free (`src/lib/pdf-doc.ts` + `src/lib/report-pdf.ts`)
using the built-in Helvetica faces. No package, no lockfile change.

## Shared query

`src/lib/report-sql.ts` now holds the row query used by both
`/api/admin/reports` and `/api/admin/reports/export`. One query means a
downloaded file cannot disagree with the on-screen summary. `limit`/`offset`
are nullable parameters; Postgres treats `LIMIT NULL` as no limit, so exports
reuse the exact paged SQL.

## Configuration

No new environment variables, dependencies, schema or migration. The route uses
the existing admin session, `DATABASE_URL`, and the existing report tables
(`job_logs`, `clients`, `field_employees`, `invoices`).

## Checks run on this branch

```
node --import tsx --test scripts/reports.test.ts scripts/report-pdf.test.ts
  -> 30 pass / 0 fail   (npm run test:reports)
```

- PDF structure: header, `%%EOF`, every xref offset, page count against page
  objects.
- Content: period, filter summary, totals, invoiced/paid columns, the
  no-amount note, the empty result message.
- Escaping: parentheses and backslashes; characters the built-in fonts cannot
  draw are replaced.
- Pagination: 150 rows produce more than one page with a repeated header.
- Layout: column widths equal the printable content width.
- Limits and names: the 5,000-row message and the attachment name.
- CSV: `=`, `+`, `@`, tab and carriage-return cells are neutralized;
  `-12.34` stays numeric; a suspicious customer name is neutralized end to end.
- Strict `tsc --noEmit` on `reports.ts`, `report-pdf.ts` and `pdf-doc.ts` is
  clean; `esbuild` parses every changed file, including the TSX page.

Not run on this host: `npm ci`, the full `tsc`/`next build`, and a browser
download. This checkout's lockfile resolves packages to
`package-firewall.replit.internal`, which is unreachable here (REC STE-319).
Replit or CI must run the build and these manual steps:

1. Sign in as admin and open **Reports**.
2. Apply a date range and confirm the totals on screen.
3. Click **Download PDF**; open the file; confirm the period, totals and
   visit count match the screen.
4. Click **Export CSV**; open it in a spreadsheet; confirm a customer name that
   begins with `=` is shown as text, not evaluated.
5. Select a range above 5,000 visits and confirm the PDF request answers with
   the limit message rather than a partial document.
6. Sign out and request both URLs directly; both must answer `401`.

## Remaining gaps

- No logo image in the PDF: the writer has only the built-in fonts.
- No invoice/paid detail per invoice, only the per-visit totals.
- No scheduled or emailed reports; a report is generated on request.
- The page still shows the invoice and paid totals from the server's window
  query; the PDF recomputes from the full row set, and the two agree because
  both use the same filters and the same rows.
- A range above 5,000 visits cannot be exported as a PDF in one file. Splitting
  by month is the current workaround.

## Relationship to the stopped work

The stopped run's unsaved checkout proposed a PDF export and this CSV guard.
The report page, filters, SQL and CSV export from `codex/STE-587-p11-reporting`
are kept as the single P11 implementation; only the guard and the PDF were
carried over, adapted to that row shape. The free-text search and the
technician/area breakdowns from the unsaved draft were left out of this slice.
The unsaved checkout was not modified.
