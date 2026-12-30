export function isWhatsAppOrderStartCommand(command: unknown): boolean;
export function isWhatsAppWebsiteOrderCommand(command: unknown): boolean;
export function isLegacyChatOrderState(state: unknown): boolean;
export function createNormalWhatsAppOrderSession<T extends object>(
  session?: T,
): T & { orderType: "normal"; preorderDate: undefined; cart: unknown[] };
