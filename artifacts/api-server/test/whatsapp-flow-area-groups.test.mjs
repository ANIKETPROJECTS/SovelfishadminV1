import test from "node:test";
import assert from "node:assert/strict";
import {
  buildWhatsAppFlowAreaGroups,
  getWhatsAppFlowAreaGroup,
  getWhatsAppFlowAreaGroupChoices,
} from "../src/services/whatsapp-flow-area-groups.mjs";

const activeAreas = [
  { name: "CSMT" },
  { name: "Dadar" },
  { name: "Saki Naka" },
  { name: "Kings Circle" },
  { name: "Seawoods Darave" },
  { name: "Mansarovar" },
  { name: "Airoli" },
  { name: "Chakala" },
  { name: "JB Nagar" },
  { name: "Bandra Kurla Complex (BKC)" },
  { name: "Unlisted Area" },
];

test("location choices are the three requested railway lines with no Other option", () => {
  assert.deepEqual(getWhatsAppFlowAreaGroupChoices(), [
    { id: "central_line", title: "Central Line" },
    { id: "harbour_line", title: "Harbour Line" },
    { id: "western_line", title: "Western Line" },
  ]);
});

test("active locations are grouped under their line and unmatched locations are omitted", () => {
  const groups = buildWhatsAppFlowAreaGroups(activeAreas);

  assert.deepEqual(groups.map((group) => group.title), [
    "Central Line",
    "Harbour Line",
    "Western Line",
  ]);
  assert.deepEqual(groups[0].areas.map((area) => area.name), [
    "CSMT",
    "Dadar",
    "Saki Naka",
  ]);
  assert.deepEqual(groups[1].areas.map((area) => area.name), [
    "Kings Circle",
    "Seawoods Darave",
    "Mansarovar",
    "Airoli",
  ]);
  assert.deepEqual(groups[2].areas.map((area) => area.name), [
    "Chakala",
    "JB Nagar",
    "Bandra Kurla Complex (BKC)",
  ]);
  assert.ok(groups.every((group) => group.areas.every((area) => area.name !== "Unlisted Area")));
});

test("selected city lookup is scoped to its railway line", () => {
  assert.equal(
    getWhatsAppFlowAreaGroup(activeAreas, "central_line").areas.some((area) => area.name === "Dadar"),
    true,
  );
  assert.equal(
    getWhatsAppFlowAreaGroup(activeAreas, "western_line").areas.some((area) => area.name === "Dadar"),
    false,
  );
  assert.equal(getWhatsAppFlowAreaGroup(activeAreas, "other"), undefined);
});
