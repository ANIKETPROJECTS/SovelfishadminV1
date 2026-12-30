import test from "node:test";
import assert from "node:assert/strict";
import { getWhatsAppEventRetryDelayMs } from "../src/services/whatsapp-event-retry.mjs";

test("inbound WhatsApp retry delays grow briefly and cap at 15 seconds", () => {
  assert.deepEqual(
    [0, 1, 2, 3, 4, 5, 8].map(getWhatsAppEventRetryDelayMs),
    [2_000, 2_000, 4_000, 8_000, 15_000, 15_000, 15_000],
  );
});
