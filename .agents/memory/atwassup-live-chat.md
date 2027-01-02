---
name: AtWassup Live Chat
description: Current Live Chat provider and the mismatch with older Admark assumptions.
---

The user wants a native FSX Admin Live Chat inbox that displays AtWassup conversations, not an iframe that shows AtWassup's sign-in page. The native module should include a text composer, emoji picker, and approved template replies, but must not include AtWassup's Profile section. Document attachments are deferred for now at the user's direction. The deployed provider is AtWassup, not Admark. Its dashboard routes such as `/api/conversations` use a session JWT and reject the tenant key, but the tenant key works with the server-to-server `/api/integrations/v1/whatsapp` endpoints for conversations, messages, templates, and sends. Order/payment status templates must use the same AtWassup send API as staff messages or they will not be included in the Live Chat history. The user confirmed that routed status templates appear in both FSX Admin Live Chat and AtWassup on the VPS and in Replit.

**Why:** An embedded provider login does not meet the requirement to view Fresh Stock chats inside its own Admin module. The user wants staff replies and templates in FSX while keeping provider-only Profile details out of the Admin module, and chose to skip document attachments for now. Using the documented integration API avoids borrowing an expiring dashboard session token. Sending status templates through that API was verified to populate both inboxes in development and on the VPS.

**How to apply:** Keep the native FSX chat UI and use the tenant key only on AtWassup's server-to-server integration API. Route status templates through AtWassup's `messages/template` endpoint so the provider conversation history remains complete. Keep keys and the Meta access token server-side; do not embed the provider login, use Admark for Live Chat, include the Profile section, or send test messages to real customers.
