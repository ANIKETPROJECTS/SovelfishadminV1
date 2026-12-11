export function parseWhatsAppOrder(text: string, products: any[], areas?: any[]): {
  phones: string[];
  name: string;
  email: string;
  pincode: string;
  area: string;
  address: string;
  cuttingInstructions: string[];
  items: Array<{ productId: string; name: string; unit: string; price: number; quantity: number; cuttingMethods: string[]; line: string; bulkWeightKg?: number; bulkSourceWeightKg?: number; bulkPricePerKg?: number; bulkBaseName?: string; bulkWeightStepGrams?: string; posWeightOverride?: boolean }>;
  warnings: string[];
};
