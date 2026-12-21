function sanitizeTemplateParameter(value) {
  const sanitized = String(value ?? "")
    .replace(/[\r\n\t]+/g, " | ")
    .replace(/ {2,}/g, " ")
    .trim();
  return sanitized || " ";
}

export function buildPaymentTemplateVariables(templateName, { customerName, amount, orderId }) {
  const name = String(customerName ?? "").trim() || "Customer";
  const paymentAmount = String(amount ?? "");
  const reference = String(orderId ?? "");
  if (templateName === "payment_successful") return [name, paymentAmount, reference];
  if (templateName === "payment_failed_retry") return [name, reference, paymentAmount];
  throw new TypeError(`Unsupported payment template: ${templateName}`);
}

export function buildOrderTemplateVariables(templateName, { customerName, amount, orderId, items }) {
  const name = String(customerName ?? "").trim() || "Customer";
  const reference = String(orderId ?? "");
  const orderAmount = String(amount ?? "");
  const itemSummary = String(items ?? "").trim() || "Items not listed";

  switch (templateName) {
    case "order_confirmed":
      return [name, reference, orderAmount, itemSummary];
    case "order_out_for_delivery":
      return [name, reference, orderAmount];
    case "order_delivered":
    case "order_cancelled":
      return [name, reference];
    default:
      throw new TypeError(`Unsupported order template: ${templateName}`);
  }
}

export function buildMetaWhatsAppTemplatePayload({ to, templateName, bodyParameters, languageCode = "en_US" }) {
  if (!to || !templateName || !Array.isArray(bodyParameters)) {
    throw new TypeError("A recipient, template name, and body parameter array are required");
  }

  return {
    messaging_product: "whatsapp",
    recipient_type: "individual",
    to: String(to),
    type: "template",
    template: {
      name: String(templateName),
      language: { code: String(languageCode) },
      components: [
        {
          type: "body",
          parameters: bodyParameters.map((value) => ({
            type: "text",
            text: sanitizeTemplateParameter(value),
          })),
        },
      ],
    },
  };
}
