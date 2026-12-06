export function resolveProductAvailability(product: {
  isAvailable?: unknown;
  status?: unknown;
}): boolean;

export function normalizeProductAvailability(
  status?: unknown,
  isAvailable?: unknown,
): { isAvailable: boolean; status: string };
