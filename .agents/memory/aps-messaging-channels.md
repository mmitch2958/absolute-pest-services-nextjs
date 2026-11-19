---
name: APS messaging channels
description: User-confirmed current channels and limits for customer notifications.
---

Website form submissions use the existing email delivery method. SMS is not currently used and must stay off unless the user explicitly approves; SMS sends require `APS_SMS_ENABLED=true` as well as Twilio settings.

**Why:** The user clarified the operating model after noticing SMS references in the code and asked that form delivery remain unchanged. The explicit opt-in gate prevents stale provider configuration from triggering an unintended text.

**How to apply:** Keep the existing email path intact, leave `APS_SMS_ENABLED` unset unless approved, mock or block sends during tests, and leave scheduled messaging disabled. Ask before changing providers or enabling either channel.
