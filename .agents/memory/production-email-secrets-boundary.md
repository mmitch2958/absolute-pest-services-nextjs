---
name: Production form email boundary
description: User's instruction to preserve the working form-to-email code, production credentials, and deployment configuration.
---

Treat the working form-to-email code, production email credentials, and deployment settings as read-only. Do not edit, refactor, rotate, remove, replace, or republish them without the user's explicit approval.

**Why:** The user confirmed that production form emails work and wants the existing behavior preserved.

**How to apply:** Before changing the form submission/email path, production secrets, SendGrid credentials, or deployment configuration, get explicit approval. Read-only status checks are acceptable; never display secret values.
