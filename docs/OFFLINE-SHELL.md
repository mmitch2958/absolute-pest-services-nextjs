# Field app shell and offline reloads (STE-561)

The field pages now open after a reload, or a fresh open, with no connection.
This is the shell that makes the offline job-log queue (STE-540 P9) useful in
the most common real case: the phone locks, the browser drops the tab, or a
technician walks into a basement.

## What is cached

`public/sw.js` caches two things on the device:

1. The rendered HTML of `/field`, `/field/log`, `/field/history` and
   `/field/schedule` (`aps-field-v1-shell`).
2. The `/_next/static/*` scripts, styles and fonts those pages reference
   (`aps-field-v1-assets`). The worker reads them out of the rendered HTML at
   install time and also stores any asset the page loads while online.

Nothing else is stored:

- `/api/*` is never intercepted or cached. The offline queue owns retries, and a
  cached answer would hide a real server failure.
- `/admin/*` and every public marketing page are never cached.
- Third-party requests (tag manager, Turnstile, analytics) are not intercepted.
- Cached HTML contains no customer data. The field screens read job data from
  the API and from IndexedDB, neither of which the worker touches.

## Request handling

| Request | Behaviour |
| --- | --- |
| `/field/*` navigation | Network first. The response is stored and served fresh. With no network the stored copy is served, and an unknown field route falls back to the Log Job shell. |
| `/_next/static/*` | Cache first, then network; the response is stored. Build assets are content-addressed, so this is safe. |
| `/api/*`, `/admin/*`, other origins, non-GET | Passed through untouched. |

A redirect is never stored. If the app ever sends a field route to sign-in, the
device keeps the previous shell instead of pinning the technician to a screen
that cannot work offline.

## Registration

`app/field/layout.tsx` mounts `FieldServiceWorker`, which registers `/sw.js` on
`load`. Registration is best effort: a browser without service-worker support,
a private window that blocks storage, or a dev run still loads the pages.

`next.config.ts` serves `/sw.js` with `Cache-Control: no-cache` so a deployment
is picked up on the next online visit. `activate` deletes every older
`aps-field-*` cache, and the asset cache is capped at 200 entries.

## Update path

- New deployment: the worker updates on the next online visit and re-caches the
  shell for the new build. Old chunk URLs stay usable until the next version
  bump.
- Change the cache policy or stored routes: bump `VERSION` in `public/sw.js` so
  activation drops the old caches.
- Remove the feature: delete `public/sw.js`, the registration component and the
  `/field` layout, then bump `VERSION` once so existing devices clear their
  caches.

## Verification

```bash
node --import tsx --test scripts/service-worker.test.ts   # or: npm run test:pwa
```

The test loads the real `public/sw.js` in a simulated worker scope and checks
install precaching, offline navigation, the Log Job fallback, redirect
rejection, API/admin/third-party pass-through, offline assets and cache cleanup.

Manual check on a phone or emulator:

1. Sign in with a field PIN while online and open `/field/log`.
2. Wait a few seconds for the shell to finish caching.
3. Turn on airplane mode and reload `/field/log`. The form must render.
4. Submit a job log. The form must show "Saved on this device" and the record
   must send after the connection returns (STE-540 P9).

Browser checks on a real device are not part of the automated test and remain
QA work for the field portal.
