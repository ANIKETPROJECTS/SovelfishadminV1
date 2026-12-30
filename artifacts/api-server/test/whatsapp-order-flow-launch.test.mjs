import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWhatsAppOrderFlowUnavailableMessage,
  buildWhatsAppOrderFlowInitResponse,
  buildWhatsAppOrderFlowInteractive,
  sendWhatsAppOrderFlowOrUnavailable,
} from "../src/services/whatsapp-order-flow-launch.mjs";

test("Flow fallback explains WhatsApp Web limits and offers phone, website, and support", () => {
  const message = buildWhatsAppOrderFlowUnavailableMessage(
    "919619590694",
    "https://freshstockxchange.com/",
  );

  assert.match(message, /do not open in WhatsApp Web/);
  assert.match(message, /Android or iPhone/);
  assert.match(message, /https:\/\/freshstockxchange\.com\//);
  assert.match(message, /\+919619590694/);
});

test("Flow send uses data_exchange without flow_action_payload", () => {
  const interactive = buildWhatsAppOrderFlowInteractive(
    "Fill in your order form.",
    "1234567890",
    "order-flow-token",
  );

  assert.equal(interactive.type, "flow");
  assert.equal(interactive.action.parameters.flow_action, "data_exchange");
  assert.equal("flow_action_payload" in interactive.action.parameters, false);
});

test("Flow INIT returns ORDER_ITEM and includes the prepared screen data", () => {
  const data = {
    flow_token: "order-flow-token",
    categories: [{ id: "Fish", title: "Fish" }],
    cart_summary: "Your cart is empty.",
  };

  assert.deepEqual(buildWhatsAppOrderFlowInitResponse(data), {
    screen: "ORDER_ITEM",
    data,
  });
});

test("a Meta Flow send failure logs the error without returning to the chat product picker", async () => {
  const events = [];
  const sent = await sendWhatsAppOrderFlowOrUnavailable({
    sendFlow: async () => ({ ok: false, error: "Meta rejected the Flow request (code 131009)." }),
    onFailure: (error) => events.push({ type: "logged", error }),
    onUnavailable: async () => events.push({ type: "notice", target: "connect with staff" }),
  });

  assert.equal(sent, false);
  assert.deepEqual(events, [
    { type: "logged", error: "Meta rejected the Flow request (code 131009)." },
    { type: "notice", target: "connect with staff" },
  ]);
});

test("a Flow network exception reports unavailable, while success does not", async () => {
  const events = [];
  const failed = await sendWhatsAppOrderFlowOrUnavailable({
    sendFlow: async () => {
      throw new Error("Meta connection timed out");
    },
    onFailure: (error) => events.push(`logged:${error}`),
    onUnavailable: () => events.push("connect with staff"),
  });
  const succeeded = await sendWhatsAppOrderFlowOrUnavailable({
    sendFlow: async () => ({ ok: true, messageId: "wamid.test" }),
    onFailure: (error) => events.push(`unexpected-log:${error}`),
    onUnavailable: () => events.push("unexpected-legacy-picker"),
  });

  assert.equal(failed, false);
  assert.equal(succeeded, true);
  assert.deepEqual(events, ["logged:Meta connection timed out", "connect with staff"]);
});
