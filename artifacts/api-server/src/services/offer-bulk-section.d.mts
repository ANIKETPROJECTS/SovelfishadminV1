export type OfferBulkCuttingOption = {
  id: string;
  name: string;
  price: number;
};

export type OfferBulkItem = {
  productId: string;
  priceOverride: number | null;
  isFree: boolean;
  cuttingOptions: OfferBulkCuttingOption[];
};

export function normalizeOfferBulkItems(value: unknown):
  | { valid: true; items: OfferBulkItem[] }
  | { valid: false; errorMessage: string };
