import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWhatsAppFlowAreaPage,
  resolveWhatsAppFlowAreaSelection,
  WHATSAPP_FLOW_AREA_NEXT_ID,
  WHATSAPP_FLOW_AREA_MAX_OPTIONS,
  WHATSAPP_FLOW_AREA_PAGE_SIZE,
  WHATSAPP_FLOW_AREA_PREVIOUS_ID,
} from "../src/services/whatsapp-flow-area-options.mjs";

const locations = Array.from({ length: 425 }, (_, index) => ({ name: `Delivery Area ${index + 1}` }));

test("all delivery areas are available through pages under Meta's dropdown limit", () => {
  const pages = [];
  for (let page = 0; page < 3; page += 1) {
    pages.push(buildWhatsAppFlowAreaPage(locations, page));
  }

  assert.equal(pages[0].areas.length, WHATSAPP_FLOW_AREA_PAGE_SIZE + 1);
  assert.equal(pages[1].areas.length, WHATSAPP_FLOW_AREA_MAX_OPTIONS);
  assert.equal(pages[2].areas.length, 30);
  assert.ok(pages.every((page) => page.areas.length <= WHATSAPP_FLOW_AREA_MAX_OPTIONS));

  const selectable = pages.flatMap((page) => page.areas)
    .filter((option) => !option.id.startsWith("__flow_areas_"))
    .map((option) => option.id);
  assert.equal(selectable.length, locations.length);
  assert.equal(new Set(selectable).size, locations.length);
  assert.equal(selectable[0], "Delivery Area 1");
  assert.equal(selectable.at(-1), "Delivery Area 425");
});

test("all configured areas appear in one selector when there are at most 200", () => {
  const oneNinetyNine = buildWhatsAppFlowAreaPage(
    Array.from({ length: 199 }, (_, index) => ({ name: `Area ${index + 1}` })),
  );
  const twoHundred = buildWhatsAppFlowAreaPage(
    Array.from({ length: 200 }, (_, index) => ({ name: `Area ${index + 1}` })),
  );

  assert.equal(oneNinetyNine.areas.length, 199);
  assert.equal(twoHundred.areas.length, 200);
  assert.equal(oneNinetyNine.pageCount, 1);
  assert.equal(twoHundred.pageCount, 1);
  assert.match(oneNinetyNine.hint, /All 199 active locations are in the list/);
});

test("area paging resolves next, previous, and valid selections while rejecting unknown areas", () => {
  assert.deepEqual(
    resolveWhatsAppFlowAreaSelection(locations, WHATSAPP_FLOW_AREA_NEXT_ID, 0),
    { page: 1, areaValue: "" },
  );
  assert.deepEqual(
    resolveWhatsAppFlowAreaSelection(locations, WHATSAPP_FLOW_AREA_PREVIOUS_ID, 1),
    { page: 0, areaValue: "" },
  );
  assert.deepEqual(
    resolveWhatsAppFlowAreaSelection(locations, "Delivery Area 200", 1),
    { page: 1, areaValue: "Delivery Area 200" },
  );
  assert.deepEqual(
    resolveWhatsAppFlowAreaSelection(locations, "Delivery Area 1", 1),
    { page: 1, areaValue: "", error: true },
  );
  assert.deepEqual(
    resolveWhatsAppFlowAreaSelection(locations, "not an area", 0),
    { page: 0, areaValue: "", error: true },
  );
});

test("selected location is returned only when it belongs to the displayed page", () => {
  const page = buildWhatsAppFlowAreaPage(locations, 1, "Delivery Area 200");
  assert.equal(page.areaValue, "Delivery Area 200");
  assert.equal(buildWhatsAppFlowAreaPage(locations, 0, "Delivery Area 200").areaValue, "");
});
