export function createMetaCatalogRetailerId(
  subHubId: string,
  orderType: "normal" | "preorder",
  optionKey: string,
): string;

export function resolveMetaCatalogImageUrl(imageUrl: string, imageBaseUrl?: string): string | null;

export function resolveMetaCatalogProductLink(
  configuredLink?: string,
  fallbackPhone?: string,
): string | null;

export function buildMetaCatalogProduct(options: {
  option: {
    optionKey: string;
    name: string;
    price: number;
    unit?: string;
    availableQuantity?: number;
    imageUrl?: string;
    description?: string;
  };
  subHubId: string;
  orderType: "normal" | "preorder";
  imageBaseUrl?: string;
  productLink: string | null;
  brand?: string;
}): {
  id: string;
  title: string;
  description: string;
  availability: "in stock" | "out of stock";
  condition: "new";
  price: string;
  link: string;
  image_link: string;
  brand: string;
} | null;

export function createMetaCatalogDigest(products: Array<Record<string, unknown>>): string;

export function syncMetaCatalogProducts(
  products: Array<Record<string, unknown>>,
  options?: {
    catalogId: string;
    accessToken: string;
    graphVersion?: string;
    fetchImpl?: typeof fetch;
    maxWaitMs?: number;
    pollIntervalMs?: number;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<Record<string, any>>;
