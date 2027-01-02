function sanitizeTemplateParameter(value) {
  const sanitized = String(value ?? "")
    .replace(/[\r\n\t]+/g, " | ")
    .replace(/ {2,}/g, " ")
    .trim();
  return sanitized || " ";
}

export function buildAtWassupTemplatePayload({
  phoneNumberId,
  to,
  templateName,
  bodyParameters,
  languageCode = "en_US",
  clientMessageId,
}) {
  if (!phoneNumberId || !to || !templateName || !languageCode || !clientMessageId ||
    !Array.isArray(bodyParameters)) {
    throw new TypeError("A phone number ID, recipient, template, language, request ID, and parameter array are required");
  }

  return {
    phoneNumberId: String(phoneNumberId),
    to: String(to),
    templateName: String(templateName),
    languageCode: String(languageCode),
    clientMessageId: String(clientMessageId),
    ...(bodyParameters.length ? {
      components: [{
        type: "body",
        parameters: bodyParameters.map((text) => ({
          type: "text",
          text: sanitizeTemplateParameter(text),
        })),
      }],
    } : {}),
  };
}
