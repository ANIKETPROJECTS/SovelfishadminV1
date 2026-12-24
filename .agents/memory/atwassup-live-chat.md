---
name: AtWassup Live Chat
description: Current Live Chat provider and the mismatch with older Admark assumptions.
---

The user wants a native FSX Admin Live Chat inbox that displays AtWassup conversations, not an iframe that shows AtWassup's sign-in page. The deployed provider is AtWassup, not Admark. Its dashboard routes such as `/api/conversations` use a session JWT and reject the tenant key, but the tenant key works with the server-to-server `/api/integrations/v1/whatsapp` endpoints for conversations, messages, templates, and text sends.

**Why:** An embedded provider login does not meet the requirement to view Fresh Stock chats inside its own Admin module. Using the documented integration API avoids borrowing an expiring dashboard session token.

**How to apply:** Keep the native FSX chat UI and use the tenant key only on AtWassup's server-to-server integration API. Keep the key and Meta access token server-side; do not embed the provider login, use Admark for Live Chat, or send test messages to real customers.
