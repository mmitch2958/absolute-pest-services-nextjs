<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:critical-repo-rules -->
## 🔴 CRITICAL — Repo Protection Rules

**This workspace is the production APS Next.js codebase. You are FORBIDDEN from pushing to `SteelCity-ai/AbsolutePestServices.com.git`.**

### Allowed remotes (SAFE to push to):
- `personal` → `mmitch2958/absolute-pest-services-nextjs.git`

### Forbidden remotes (NEVER push to):
- `origin` → `SteelCity-ai/AbsolutePestServices.com.git` ❌ DO NOT TOUCH ❌

Before every `git push`, verify which remote you are pushing to. If in doubt, ask.

This rule exists because `SteelCity-ai/AbsolutePestServices.com.git` is the **OLD Express repo**. It is historical context only and Steel City AI is no longer continuing work from that repo. All new APS planning, code changes, QA, deployment notes, and handoffs must use `mmitch2958/absolute-pest-services-nextjs`.
<!-- END:critical-repo-rules -->
