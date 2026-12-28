import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAtWassupUrl,
  mapAtWassupConversation,
  mapAtWassupMessage,
} from "../src/services/atwassup-live-chat.mjs";

test("builds server-side tenant API URLs with required account ID and query filters", () => {
  const url = buildAtWassupUrl(
    "https://chat.example.test/base",
    "phone-123",
    "conversations",
    { status: "CLOSED", limit: 50 },
  );

  assert.equal(url.origin, "https://chat.example.test");
  assert.equal(url.pathname, "/api/integrations/v1/whatsapp/conversations");
  assert.equal(url.searchParams.get("phoneNumberId"), "phone-123");
  assert.equal(url.searchParams.get("status"), "CLOSED");
  assert.equal(url.searchParams.get("limit"), "50");
});

test("rejects insecure, credential-bearing, and malformed provider URLs", () => {
  assert.throws(() => buildAtWassupUrl("http://chat.example.test", "phone-123", "conversations"));
  assert.throws(() => buildAtWassupUrl("https://user:pass@chat.example.test", "phone-123", "conversations"));
  assert.throws(() => buildAtWassupUrl("not-a-url", "phone-123", "conversations"));
  assert.throws(() => buildAtWassupUrl("https://chat.example.test", "phone-123", "../conversations"));
});

test("maps AtWassup conversation fields to the native inbox contract", () => {
  const contact = mapAtWassupConversation({
    id: "conversation-1",
    contactId: "contact-1",
    contactPhone: "+919999000000",
    contactName: "Test Customer",
    status: "Closed",
    lastMessage: "A previous message",
    lastMessageDirection: "INBOUND",
    lastMessageAt: "2026-12-24T08:30:00.000Z",
    windowOpen: false,
    unread: 2,
  });

  assert.equal(contact.id, "contact-1");
  assert.equal(contact.number, "+919999000000");
  assert.equal(contact.name, "Test Customer");
  assert.equal(contact.chatstate, "CLOSED");
  assert.equal(contact.windowOpen, false);
  assert.equal(contact.unread, 2);
  assert.equal(contact.lastmessage?.text?.body, "A previous message");
  assert.equal(contact.lastmessage?.from, "customer");
});

test("maps inbound text and media messages without changing provider IDs", () => {
  const text = mapAtWassupMessage({
    id: "message-1",
    direction: "INBOUND",
    body: "Hello",
    type: "text",
    status: "DELIVERED",
    createdAt: "2026-12-24T08:30:00.000Z",
  });
  assert.equal(text.id, "message-1");
  assert.equal(text.direction, "INBOUND");
  assert.equal(text.from, "customer");
  assert.deepEqual(text.text, { body: "Hello" });
  assert.equal(text.status, "delivered");

  const image = mapAtWassupMessage({
    id: "message-2",
    direction: "OUTBOUND",
    body: "See this",
    type: "media",
    mediaType: "image",
    mediaId: "media-1",
    mediaUrl: { url: "https://media.example.test/image.jpg" },
  });
  assert.equal(image.type, "image");
  assert.equal(image.direction, "OUTBOUND");
  assert.equal(image.from, undefined);
  assert.deepEqual(image.image, {
    id: "media-1",
    url: "https://media.example.test/image.jpg",
    filename: undefined,
    caption: "See this",
  });
});

test("maps provider direction aliases and explicit sender flags to chat sides", () => {
  assert.equal(mapAtWassupMessage({ direction: "incoming" }).direction, "INBOUND");
  assert.equal(mapAtWassupMessage({ direction: "outgoing" }).direction, "OUTBOUND");
  assert.equal(mapAtWassupMessage({ message_direction: "received" }).direction, "INBOUND");
  assert.equal(mapAtWassupMessage({ fromMe: true }).direction, "OUTBOUND");
  assert.equal(mapAtWassupMessage({ is_inbound: true }).direction, "INBOUND");
});
