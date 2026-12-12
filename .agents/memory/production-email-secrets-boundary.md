---
name: Production email secrets boundary
description: User's instruction to preserve the working production email credentials and deployment configuration.
---

Treat production email credentials and deployment settings as read-only. Do not rotate, remove, replace, or republish them without the user's explicit approval.

**Why:** The user confirmed that production form emails work and said they do not want those settings disturbed.

**How to apply:** Before changing production secrets, SendGrid credentials, or deployment configuration, get explicit approval. Read-only status checks are acceptable; never display secret values.
