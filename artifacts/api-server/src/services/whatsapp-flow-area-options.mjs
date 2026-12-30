export const WHATSAPP_FLOW_AREA_PAGE_SIZE = 180;
export const WHATSAPP_FLOW_AREA_NEXT_ID = "__flow_areas_next__";
export const WHATSAPP_FLOW_AREA_PREVIOUS_ID = "__flow_areas_previous__";

function normalizedAreas(areas) {
  const seen = new Set();
  return (Array.isArray(areas) ? areas : []).filter((area) => {
    const name = String(area?.name ?? "").trim();
    const key = name.toLocaleLowerCase("en-IN");
    if (!name || !key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function filterWhatsAppFlowAreas(areas, searchTerm = "") {
  const query = String(searchTerm ?? "").trim().toLocaleLowerCase("en-IN");
  return normalizedAreas(areas).filter((area) =>
    !query || String(area.name).trim().toLocaleLowerCase("en-IN").includes(query),
  );
}

export function buildWhatsAppFlowAreaPage(areas, requestedPage = 0, selectedArea = "") {
  const availableAreas = normalizedAreas(areas);
  const pageCount = Math.max(1, Math.ceil(availableAreas.length / WHATSAPP_FLOW_AREA_PAGE_SIZE));
  const page = Math.max(0, Math.min(pageCount - 1, Math.trunc(Number(requestedPage) || 0)));
  const pageAreas = availableAreas.slice(
    page * WHATSAPP_FLOW_AREA_PAGE_SIZE,
    (page + 1) * WHATSAPP_FLOW_AREA_PAGE_SIZE,
  );
  const options = pageAreas.map((area) => {
    const name = String(area.name).trim();
    return { id: name, title: name };
  });
  if (page > 0) {
    options.unshift({ id: WHATSAPP_FLOW_AREA_PREVIOUS_ID, title: "Previous locations" });
  }
  if (page < pageCount - 1) {
    options.push({ id: WHATSAPP_FLOW_AREA_NEXT_ID, title: "More locations" });
  }
  const selected = pageAreas.find((area) =>
    String(area.name).trim().toLocaleLowerCase("en-IN") === String(selectedArea).trim().toLocaleLowerCase("en-IN"),
  );
  const firstVisible = availableAreas.length === 0 ? 0 : page * WHATSAPP_FLOW_AREA_PAGE_SIZE + 1;
  const lastVisible = Math.min((page + 1) * WHATSAPP_FLOW_AREA_PAGE_SIZE, availableAreas.length);
  const hint = availableAreas.length === 0
    ? "No active delivery locations are configured."
    : pageCount === 1
      ? `All ${availableAreas.length} active locations are in the list.`
      : `Locations ${firstVisible}–${lastVisible} of ${availableAreas.length}. Select More or Previous locations to browse.`;

  return {
    areas: options,
    page,
    pageCount,
    areaValue: selected ? String(selected.name).trim() : "",
    hint,
  };
}

export function resolveWhatsAppFlowAreaSelection(areas, selection, requestedPage = 0) {
  const page = buildWhatsAppFlowAreaPage(areas, requestedPage);
  const selected = String(selection ?? "").trim();
  if (selected === WHATSAPP_FLOW_AREA_NEXT_ID) {
    return { page: Math.min(page.pageCount - 1, page.page + 1), areaValue: "" };
  }
  if (selected === WHATSAPP_FLOW_AREA_PREVIOUS_ID) {
    return { page: Math.max(0, page.page - 1), areaValue: "" };
  }
  const area = page.areas.find((item) =>
    !item.id.startsWith("__flow_areas_")
      && item.id.toLocaleLowerCase("en-IN") === selected.toLocaleLowerCase("en-IN"),
  );
  if (!area) return { page: page.page, areaValue: "", error: true };
  return { page: page.page, areaValue: area.id };
}
