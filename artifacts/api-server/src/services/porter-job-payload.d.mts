export function validatePorterPayload(payload: any):
  | { valid: true; payload: { Lat: string; Lng: string; House: string; RName: string; RPhone: string; UseMyNumber: false; SaveAs: "Home" } | { Stops: { Lat: string; Lng: string; House: string; RName: string; RPhone: string; UseMyNumber: false; SaveAs: "Home" }[] } }
  | { valid: false; errorMessage: string };

export function buildPorterPayloadFromOrder(order: any):
  | { valid: true; payload: { Lat: string; Lng: string; House: string; RName: string; RPhone: string; UseMyNumber: false; SaveAs: "Home" } }
  | { valid: false; errorMessage: string };

export function buildPorterPayloadFromOrders(orders: any[]):
  | { valid: true; payload: { Stops: { Lat: string; Lng: string; House: string; RName: string; RPhone: string; UseMyNumber: false; SaveAs: "Home" }[] } }
  | { valid: false; errorMessage: string };

export function validatePorterJobPayload(payload: any, expectedStopCount: number): ReturnType<typeof validatePorterPayload>;

export function validatePorterMergeSubHub(orders: any[]):
  | { valid: true; errorMessage: "" }
  | { valid: false; errorMessage: string };
