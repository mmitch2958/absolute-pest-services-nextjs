# Dependency security maintenance

## Security constraints

- Send email through `src/lib/sendgrid.ts`, which calls SendGrid's Mail Send API
  using native `fetch`. The SendGrid SDK currently depends on `deepmerge`, whose
  prototype-poisoning advisory (GHSA-gcqx-w48m-w2h4) has no patched release.
  Do not restore that SDK until its dependency tree is safe.
- The UUID override intentionally stays on the patched **11.x** line: the
  Google storage dependencies use CommonJS `require('uuid')`, while UUID 12+
  is ESM-only.
- Scope the minimatch override to **10.x consumers**. Older ESLint plugins use
  minimatch 3's different API and must not receive a global major-version override.
- The direct dependencies and transitive overrides in `package.json` set safe
  minimum versions. Commit `package-lock.json` with any changes so fresh installs
  resolve the same tree.

## Verification

Run:

```sh
npm run test:dependencies
npx tsc --noEmit
npm audit
npx eslint src/lib/email.ts src/lib/sendgrid.ts scripts/sendgrid.test.ts scripts/dependency-security.test.ts
NODE_OPTIONS=--max-old-space-size=3072 npx next build --webpack
```

The regression tests cover SendGrid payloads, invoice CC and office copies,
contact/job notifications, missing configuration, failed delivery, timeouts,
UUID consumer compatibility, TypeScript ESLint's glob matching, native image
processing, and schema validation. Email requests are mocked: tests do not send
real messages or require a provider credential.

The repository-wide `npm run lint` has pre-existing findings outside this change;
compare against the baseline rather than disabling rules or changing unrelated
application code during a dependency update.
