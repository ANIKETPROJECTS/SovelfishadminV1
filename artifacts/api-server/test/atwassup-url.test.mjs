import test from "node:test";
import assert from "node:assert/strict";
import { buildAtWassupLiveChatUrl } from "../src/services/atwassup-url.mjs";

test("builds the AtWassup Live Chat URL from an HTTPS base", () => {
  assert.equal(
    buildAtWassupLiveChatUrl("https://chat.example.test"),
    "https://chat.example.test/live-chat",
  );
});

test("ignores configured base paths and query strings", () => {
  assert.equal(
    buildAtWassupLiveChatUrl("https://chat.example.test/api?source=admin"),
    "https://chat.example.test/live-chat",
  );
});

test("rejects invalid or insecure provider URLs", () => {
  assert.equal(buildAtWassupLiveChatUrl(""), null);
  assert.equal(buildAtWassupLiveChatUrl("not-a-url"), null);
  assert.equal(buildAtWassupLiveChatUrl("http://chat.example.test"), null);
  assert.equal(buildAtWassupLiveChatUrl("https://user:password@chat.example.test"), null);
});
