---
name: APS messaging channels
description: User-confirmed current channels and limits for customer notifications.
---

Website form submissions use the existing email delivery method. The user says SMS is not currently used; preserve the email provider and do not configure Twilio or enable scheduled reminders without explicit approval.

**Why:** The user clarified the operating model after noticing SMS references in the code and asked that form delivery remain unchanged.

**How to apply:** Keep the existing email path intact, mock or block sends during tests, and leave SMS and scheduled messaging disabled. Ask before changing providers or enabling either channel.
