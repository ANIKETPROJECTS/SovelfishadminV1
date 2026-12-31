export type ProductOrderOption = {
  optionKey: string;
  kind: "whole_fish" | "bulk_portion" | "product" | "combo";
  productId: string;
  name: string;
  price: number;
  unit: string;
  availableQuantity: number;
  category: string;
  cuttingMethods: string[];
  inventoryBatchId?: string;
  batchNumber?: string;
  fishWeightKg?: number;
  bulkWeightKg?: number;
  bulkSourceWeightKg?: number;
  fishPricePerKg?: number;
  pieces?: string;
  serves?: string;
  isCombo?: boolean;
  comboIncludes?: Array<{ productId: string; label: string; quantity: number; cuttingMethods: string[] }>;
};

export function buildProductOrderOptions(
  products: any[],
  combos: any[],
  now?: number | Date,
): ProductOrderOption[];
