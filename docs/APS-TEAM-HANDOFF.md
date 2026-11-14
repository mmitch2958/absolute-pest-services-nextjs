# APS shared repository handoff

## Canonical repository

Use `https://github.com/SteelCity-ai/APS` for future collaboration on this
Next.js application. It was established from the current Replit workspace.
The existing repositories remain available for comparison:

- `mmitch2958/absolute-pest-services-nextjs`: previous remote for this workspace.
- `SteelCity-ai/AbsolutePestServices.com`: Paperclip's React/Vite/Express app.

The Paperclip app has unrelated Git history. Do not merge unrelated histories,
replace APS wholesale, or copy its package manifest/build configuration over APS.

## Preserve the current application

The APS baseline includes the public site, blog, admin portal, technician portal,
job logging and history, scheduling, clients, recurring service records,
inspections, and invoicing.

Preserve especially:

- `/admin`, its authentication, and admin data-management flows.
- `/field`, `/field/log`, `/field/history`, and `/field/schedule`.
- The job-log and scheduling API routes and their authorization boundaries.
- Existing public invoice links and email/SMS delivery behavior.
- Public service/location URLs, metadata, forms, and bot protection.

Source inclusion is not a claim that every flow has received fresh end-to-end
testing. Verify the affected journeys when porting features.

## Reconcile missing features

Compare the current branches of both repositories before making changes.
Paperclip's previously inspected main was
`2a271dd9b0f87e06437cf1a0aaf38941a1bd34ec`; recheck it for newer work.

Investigate and port genuinely missing behavior, including:

1. Customer self-service: account access, appointments, service requests,
   invoices, and profile management.
2. Offline technician workflows: local queueing, safe retry/synchronization,
   conflict handling, and prevention of duplicate submissions.
3. Project/milestone dashboards, employee/settings management, and reporting
   where the functionality is useful and absent from APS.
4. Appointment reminders, review requests, invoice lifecycle rules, PDFs, and
   other operational workflows where APS lacks equivalent behavior.

These are comparison candidates, not an instruction to blindly copy every
feature. Distinguish working implementations from placeholders and generated
`.next` artifacts. Inspect source, authorization, database usage, and actual
behavior.

## Collaboration and delivery rules

- Start from the latest `APS/main`; work on feature branches and submit focused
  pull requests to APS.
- Keep Next.js App Router, React, TypeScript, and this app's existing conventions.
  Adapt useful business logic instead of transplanting the Vite/Express runtime.
- Inventory schema differences and relationship/ID assumptions first. Obtain
  approval for database migrations; never run destructive pushes or production
  migrations as part of reconciliation.
- Repository code does not include live database records, provider credentials,
  uploaded media, or deployment configuration stored outside tracked files.
  Do not copy secrets into Git or assume changing repositories moves those data.
- Do not force-push, change old repositories, publish, or change the current
  Replit/deployment connections without explicit approval.
- Test authentication/authorization, job-log create/edit/history, offline retry,
  scheduling, and invoice/email behavior where changes affect them. Mock outbound
  messages; do not email real customers while testing.
- Report what was ported, what was already equivalent, what remains missing,
  required configuration/migrations, and exact checks/results for each PR.

## Customer email wording requirement

The requested service-agreement email flow is not implemented merely by creating
APS. Check its status before proposing or building it. Reuse the site's established
mail delivery path rather than introducing a new provider.

Requested copy:

> Thanks for choosing Absolute. We appreciate the opportunity to help protect
> your property.
>
> Please review your Service Agreement.
>
> We would really appreciate you leaving us a Google Review. Stay bug free!

`Service Agreement` must be a normal underlined private-document hyperlink with
no visible brackets. Only `Google Review` should link to
`https://www.google.com/maps?cid=6448368082287234615&action=write-review`.
Avoid the word "contract" in customer-facing wording.
