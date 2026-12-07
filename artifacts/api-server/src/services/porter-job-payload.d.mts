export function validatePorterPayload(payload: any):
  | { valid: true; payload: { Lat: string; Lng: string; House: string; RName: string; RPhone: string; UseMyNumber: false; SaveAs: "Home" } }
  | { valid: false; errorMessage: string };

export function buildPorterPayloadFromOrder(order: any):
  | { valid: true; payload: { Lat: string; Lng: string; House: string; RName: string; RPhone: string; UseMyNumber: false; SaveAs: "Home" } }
  | { valid: false; errorMessage: string };
