---
name: AtWassup Live Chat
description: Current Live Chat provider and the mismatch with older Admark assumptions.
---

The user wants a native FSX Admin Live Chat inbox that displays the same AtWassup conversations, not an iframe that shows AtWassup's sign-in page. The deployed provider is AtWassup, not Admark. The AtWassup client uses a session JWT for its admin routes; the configured tenant key was rejected on both webhook-management and conversation-list routes with common bearer/API-key headers.

**Why:** An embedded provider login does not meet the requirement to view Fresh Stock chats inside its own Admin module, and a provider API key that cannot read conversations is not sufficient for the native inbox.

**How to apply:** Keep the native FSX chat UI and connect it to an AtWassup API path that has authorized conversation/message access. Do not embed the provider login, assume the tenant key can access admin routes, or use Admark unless the user changes the provider.
