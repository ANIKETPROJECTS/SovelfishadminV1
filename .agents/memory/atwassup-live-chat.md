---
name: AtWassup Live Chat
description: Current Live Chat provider and the mismatch with older Admark assumptions.
---

The user says the deployed Live Chat is set up with AtWassup, not Admark. The checked-in Live Chat routes still reference Admark, so the source and deployed provider configuration may differ.

**Why:** Building against the old provider assumption could send or retrieve messages through the wrong service.

**How to apply:** For WhatsApp Live Chat and ordering work, use the configured AtWassup/Airavata base URL and tenant key after verifying its API contract. Do not assume Admark endpoints are correct unless the user changes the provider.
