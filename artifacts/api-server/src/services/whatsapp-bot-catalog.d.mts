export type WhatsAppCatalogOption = {
  optionKey: string;
  kind: "whole_fish_preorder" | "whole_fish" | "bulk_portion" | "preorder_product" | "product" | "combo";
  productId: string;
  name: string;
  category: string;
  cuttingMethods: string[];
  price: number;
  unit: string;
  availableQuantity: number;
  allowDecimalQuantity: boolean;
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

export function isPreorderOnlyProduct(product: any): boolean;
export function isProductAvailableForPreorder(product: any, date: string): boolean;
export function buildWhatsAppCatalogOptions(
  products: any[],
  combos: any[],
  orderType: "normal" | "preorder",
  deliveryDate?: string,
  now?: number | Date,
): WhatsAppCatalogOption[];
