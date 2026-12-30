export const WHATSAPP_FLOW_AREA_PAGE_SIZE: number;
export const WHATSAPP_FLOW_AREA_NEXT_ID: string;
export const WHATSAPP_FLOW_AREA_PREVIOUS_ID: string;

export function filterWhatsAppFlowAreas(
  areas: Array<{ name: string }>,
  searchTerm?: string,
): Array<{ name: string }>;

export function buildWhatsAppFlowAreaPage(
  areas: Array<{ name: string }>,
  requestedPage?: number,
  selectedArea?: string,
): { areas: Array<{ id: string; title: string }>; page: number; pageCount: number; areaValue: string; hint: string };

export function resolveWhatsAppFlowAreaSelection(
  areas: Array<{ name: string }>,
  selection: unknown,
  requestedPage?: number,
): { page: number; areaValue: string; error?: boolean };
