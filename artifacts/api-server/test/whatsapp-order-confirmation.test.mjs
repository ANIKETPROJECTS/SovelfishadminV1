import test from "node:test";
import assert from "node:assert/strict";
import {
  claimWhatsAppOrderConfirmation,
  WHATSAPP_ORDER_CONFIRMATION_STATE,
} from "../src/services/whatsapp-order-confirmation.mjs";

test("confirmation claims the same flow_confirm state shown by the review screen", async () => {
  let captured;
  const now = new Date("2026-12-30T12:00:00.000Z");
  const claimed = await claimWhatsAppOrderConfirmation({
    async updateOne(filter, update) {
      captured = { filter, update };
      return { modifiedCount: 1 };
    },
  }, "919876543210", now);

  assert.equal(WHATSAPP_ORDER_CONFIRMATION_STATE, "flow_confirm");
  assert.equal(claimed, true);
  assert.deepEqual(captured, {
    filter: { _id: "919876543210", state: "flow_confirm" },
    update: { $set: { state: "placing_order", updatedAt: now } },
  });
});

test("a repeated confirm is rejected after another handler claims it", async () => {
  const claimed = await claimWhatsAppOrderConfirmation({
    async updateOne() {
      return { modifiedCount: 0 };
    },
  }, "919876543210");

  assert.equal(claimed, false);
});
