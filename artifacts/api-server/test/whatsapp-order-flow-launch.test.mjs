import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWhatsAppOrderFlowInitResponse,
  buildWhatsAppOrderFlowInteractive,
  sendWhatsAppOrderFlowOrFallback,
} from "../src/services/whatsapp-order-flow-launch.mjs";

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

test("a Meta Flow send failure logs its error and falls back to the chat product picker", async () => {
  const events = [];
  const sent = await sendWhatsAppOrderFlowOrFallback({
    sendFlow: async () => ({ ok: false, error: "Meta rejected the Flow request (code 131009)." }),
    onFailure: (error) => events.push({ type: "logged", error }),
    fallback: async () => events.push({ type: "fallback", target: "chat product picker" }),
  });

  assert.equal(sent, false);
  assert.deepEqual(events, [
    { type: "logged", error: "Meta rejected the Flow request (code 131009)." },
    { type: "fallback", target: "chat product picker" },
  ]);
});

test("a Flow network exception also logs and falls back, while success does not", async () => {
  const events = [];
  const failed = await sendWhatsAppOrderFlowOrFallback({
    sendFlow: async () => {
      throw new Error("Meta connection timed out");
    },
    onFailure: (error) => events.push(`logged:${error}`),
    fallback: () => events.push("fallback"),
  });
  const succeeded = await sendWhatsAppOrderFlowOrFallback({
    sendFlow: async () => ({ ok: true, messageId: "wamid.test" }),
    onFailure: (error) => events.push(`unexpected-log:${error}`),
    fallback: () => events.push("unexpected-fallback"),
  });

  assert.equal(failed, false);
  assert.equal(succeeded, true);
  assert.deepEqual(events, ["logged:Meta connection timed out", "fallback"]);
});
