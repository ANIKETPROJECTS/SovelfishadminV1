export function decryptWhatsAppFlowRequest(
  body: { encrypted_aes_key?: string; initial_vector?: string; encrypted_flow_data?: string },
  privateKeyValue: string | undefined,
): { data: Record<string, any>; aesKey: Buffer; iv: Buffer };
export function encryptWhatsAppFlowResponse(
  payload: Record<string, any>,
  aesKey: Buffer,
  requestIv: Buffer,
): string;
