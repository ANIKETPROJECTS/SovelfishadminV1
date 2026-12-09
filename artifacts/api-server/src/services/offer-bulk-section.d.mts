export type OfferBulkCuttingOption = {
  id: string;
  name: string;
  price: number;
};

export type OfferBulkWeightOption = {
  id: string;
  weight: string;
  priceOverride: number | null;
  pieces: string;
  serves: string;
};

export type OfferBulkItem = {
  productId: string;
  priceOverride: number | null;
  isFree: boolean;
  weightOptions: OfferBulkWeightOption[];
  cuttingOptions: OfferBulkCuttingOption[];
};

export function normalizeOfferBulkItems(value: unknown):
  | { valid: true; items: OfferBulkItem[] }
  | { valid: false; errorMessage: string };
