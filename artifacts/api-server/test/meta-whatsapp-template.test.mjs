import test from "node:test";
import assert from "node:assert/strict";
import {
  buildMetaWhatsAppTemplatePayload,
  buildOrderTemplateVariables,
  buildPaymentTemplateVariables,
} from "../src/services/meta-whatsapp-template.mjs";

test("builds a Meta Cloud API body for the payment-success template", () => {
  assert.deepEqual(
    buildMetaWhatsAppTemplatePayload({
      to: "919876543210",
      templateName: "payment_successful",
      bodyParameters: ["Rahul", "₹1,250", "FSX12345"],
    }),
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919876543210",
      type: "template",
      template: {
        name: "payment_successful",
        language: { code: "en_US" },
        components: [{
          type: "body",
          parameters: [
            { type: "text", text: "Rahul" },
            { type: "text", text: "₹1,250" },
            { type: "text", text: "FSX12345" },
          ],
        }],
      },
    },
  );
});

test("maps order templates to their approved variable order", () => {
  const fields = {
    customerName: "Rahul",
    orderId: "FSX12345",
    amount: "₹1,250",
    items: "Pomfret x1, Tiger Prawns x2",
  };
  assert.deepEqual(
    buildOrderTemplateVariables("order_confirmed", fields),
    ["Rahul", "FSX12345", "₹1,250", "Pomfret x1, Tiger Prawns x2"],
  );
  assert.deepEqual(
    buildOrderTemplateVariables("order_out_for_delivery", fields),
    ["Rahul", "FSX12345", "₹1,250"],
  );
  assert.deepEqual(
    buildOrderTemplateVariables("order_delivered", fields),
    ["Rahul", "FSX12345"],
  );
  assert.deepEqual(
    buildOrderTemplateVariables("order_cancelled", fields),
    ["Rahul", "FSX12345"],
  );
});

test("maps payment template variables to the approved body order", () => {
  const fields = {
    customerName: "Rahul",
    amount: "₹1,250",
    orderId: "FSX12345",
  };
  assert.deepEqual(
    buildPaymentTemplateVariables("payment_successful", fields),
    ["Rahul", "₹1,250", "FSX12345"],
  );
  assert.deepEqual(
    buildPaymentTemplateVariables("payment_failed_retry", fields),
    ["Rahul", "FSX12345", "₹1,250"],
  );
});

test("builds the failed-payment template with three ordered body variables", () => {
  const payload = buildMetaWhatsAppTemplatePayload({
    to: "919876543210",
    templateName: "payment_failed_retry",
    bodyParameters: ["Rahul", "FSX12345", "₹1,250"],
  });
  assert.equal(payload.template.name, "payment_failed_retry");
  assert.deepEqual(
    payload.template.components[0].parameters.map((parameter) => parameter.text),
    ["Rahul", "FSX12345", "₹1,250"],
  );
});

test("sanitizes newline and empty variables before sending", () => {
  const payload = buildMetaWhatsAppTemplatePayload({
    to: "919876543210",
    templateName: "payment_successful",
    bodyParameters: ["Rahul\nSharma", "", "FSX12345"],
  });
  assert.deepEqual(
    payload.template.components[0].parameters.map((parameter) => parameter.text),
    ["Rahul | Sharma", " ", "FSX12345"],
  );
});

test("rejects incomplete template request data", () => {
  assert.throws(
    () => buildMetaWhatsAppTemplatePayload({ to: "", templateName: "payment_successful", bodyParameters: [] }),
    /recipient/,
  );
});
