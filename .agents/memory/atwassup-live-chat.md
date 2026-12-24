---
name: AtWassup Live Chat
description: Current Live Chat provider and the mismatch with older Admark assumptions.
---

The user says the deployed Live Chat is set up with AtWassup, not Admark. The checked-in Live Chat routes still reference Admark, so the source and deployed provider configuration may differ. The AtWassup client uses a session JWT for its admin routes; the configured tenant key was rejected on the webhook-management route with common bearer/API-key headers.

**Why:** Building against the old provider assumption could send or retrieve messages through the wrong service, and the tenant key is not interchangeable with the AtWassup admin session token.

**How to apply:** For WhatsApp Live Chat and ordering work, use AtWassup only through an API path that accepts the configured tenant key. Do not assume its admin UI routes accept that key or that Admark endpoints are correct.
