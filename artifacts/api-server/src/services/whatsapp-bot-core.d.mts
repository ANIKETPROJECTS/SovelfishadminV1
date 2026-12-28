export function verifyMetaWebhookSignature(rawBody: Buffer, signatureHeader: string | undefined, appSecret: string | undefined): boolean;
export function phonePeShaAuthorization(username: string, password: string): string;
export function verifyPhonePeShaAuthorization(header: string | undefined, username: string | undefined, password: string | undefined): boolean;
export function normalizeWhatsAppNumber(value: unknown): string;
export function resolveFreshStockSupportPhone(value: unknown): string;
export function parseMetaMessages(payload: any): Array<{
  sender: string;
  messageId: string;
  phoneNumberId: string;
  text: string;
  location?: { latitude: number; longitude: number; name?: string; address?: string };
  flowSubmission?: Record<string, any>;
  catalogOrder?: {
    catalogId: string;
    productItems: Array<{
      retailerId: string;
      quantity: string;
      itemPrice: string;
      currency: string;
    }>;
  };
}>;
export function buildMetaWhatsAppInteractivePayload(to: string, interactive: any): Record<string, any>;
export function createPhonePeWebhookEventId(rawBody: Buffer): string;
export function createWhatsAppMerchantOrderId(dateString: string, suffix: string): string;
export function normalizeIncomingCommand(value: unknown): string;
export function isWhatsAppStaffHandoffCommand(value: unknown): boolean;
export function extractMetaWhatsAppSendError(responseData: any, status: number): string;
