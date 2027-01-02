export function buildAtWassupTemplatePayload(input: {
  phoneNumberId: string;
  to: string;
  templateName: string;
  bodyParameters: string[];
  languageCode?: string;
  clientMessageId: string;
}): {
  phoneNumberId: string;
  to: string;
  templateName: string;
  languageCode: string;
  clientMessageId: string;
  components?: Array<{
    type: "body";
    parameters: Array<{ type: "text"; text: string }>;
  }>;
};
