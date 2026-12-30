import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  assertWhatsAppFlowResponseAllowed,
  WHATSAPP_ORDER_FLOW_ENTRY_SCREEN,
  WHATSAPP_ORDER_FLOW_ROUTING_MODEL,
} from "../src/services/whatsapp-flow-routing.mjs";
import {
  buildWhatsAppFlowAreaPage,
  WHATSAPP_FLOW_AREA_PAGE_SIZE,
} from "../src/services/whatsapp-flow-area-options.mjs";

const flow = JSON.parse(readFileSync(
  new URL("../flows/whatsapp-order-form.json", import.meta.url),
  "utf8",
));

test("the order Flow starts at ORDER_ITEM and its routing model is forward-only", () => {
  const screenIds = flow.screens.map((screen) => screen.id);
  assert.equal(flow.screens[0].id, WHATSAPP_ORDER_FLOW_ENTRY_SCREEN);
  assert.equal(WHATSAPP_ORDER_FLOW_ENTRY_SCREEN, "ORDER_ITEM");
  assert.deepEqual(flow.routing_model, WHATSAPP_ORDER_FLOW_ROUTING_MODEL);
  assert.deepEqual(screenIds, Object.keys(flow.routing_model));
  assert.deepEqual(screenIds, [
    "ORDER_ITEM",
    "ORDER_AREA_GROUP",
    "ORDER_AREA_RESULTS",
    "ORDER_DELIVERY",
    "ORDER_REVIEW",
  ]);
  assert.ok(!screenIds.includes("ORDER_ITEM_ADDED"));

  for (const [source, destinations] of Object.entries(flow.routing_model)) {
    assert.ok(!destinations.includes(source), `${source} must not route to itself`);
    for (const destination of destinations) {
      assert.ok(
        screenIds.indexOf(destination) > screenIds.indexOf(source),
        `${source} -> ${destination} must be forward-only`,
      );
    }
  }
});

test("the endpoint accepts the entry screen, same-screen refreshes, and configured forward routes", () => {
  const validResponses = [
    [{ action: "INIT" }, { screen: "ORDER_ITEM" }],
    [{ action: "data_exchange", screen: "ORDER_ITEM" }, { screen: "ORDER_ITEM" }],
    [{ action: "data_exchange", screen: "ORDER_ITEM" }, { screen: "ORDER_AREA_GROUP" }],
    [{ action: "data_exchange", screen: "ORDER_AREA_GROUP" }, { screen: "ORDER_AREA_RESULTS" }],
    [{ action: "data_exchange", screen: "ORDER_AREA_RESULTS" }, { screen: "ORDER_AREA_RESULTS" }],
    [{ action: "data_exchange", screen: "ORDER_AREA_RESULTS" }, { screen: "ORDER_DELIVERY" }],
    [{ action: "data_exchange", screen: "ORDER_DELIVERY" }, { screen: "ORDER_DELIVERY" }],
    [{ action: "data_exchange", screen: "ORDER_DELIVERY" }, { screen: "ORDER_REVIEW" }],
  ];

  for (const [request, response] of validResponses) {
    assert.equal(assertWhatsAppFlowResponseAllowed(request, response), response);
  }
});

test("ORDER_ITEM shows the cart, omits quantity input, and offers add-item and checkout actions", () => {
  const itemScreen = flow.screens.find((screen) => screen.id === "ORDER_ITEM");
  const components = itemScreen.layout.children;
  const texts = components
    .filter((component) => component.type === "TextBody")
    .map((component) => component.text);

  assert.ok(texts.includes("${data.cart_summary}"));
  assert.ok(!texts.includes("${data.item_count}"));
  assert.equal("item_count" in itemScreen.data, false);
  assert.equal("quantity_value" in itemScreen.data, false);
  assert.equal(components.some((component) => component.name === "quantity"), false);
  assert.equal(
    components.find((component) => component.name === "category")["init-value"],
    "${data.category_value}",
  );
  assert.equal(
    components.find((component) => component.name === "product_key")["init-value"],
    "${data.product_value}",
  );
  assert.equal(
    components.find((component) => component.name === "product_key").required,
    "${data.show_product}",
  );
  assert.equal(
    components.find((component) => component.name === "continue_order")["on-select-action"].payload.event,
    "continue_to_delivery",
  );
  assert.equal(
    "init-value" in components.find((component) => component.name === "continue_order"),
    false,
  );
  assert.equal(
    components.find((component) => component.type === "Footer")["on-click-action"].payload.event,
    "add_item",
  );
  assert.equal(
    "quantity" in components.find((component) => component.type === "Footer")["on-click-action"].payload,
    false,
  );
});

test("railway line and location lists use dropdowns without text search", () => {
  const groupScreen = flow.screens.find((screen) => screen.id === "ORDER_AREA_GROUP");
  const groupComponents = groupScreen.layout.children;
  const groupDropdown = groupComponents.find((component) => component.name === "area_group");
  assert.equal(groupDropdown["data-source"], "${data.area_groups}");
  assert.equal(groupDropdown["on-select-action"].payload.event, "select_area_group");
  assert.equal(groupDropdown["on-select-action"].payload.area_group, "${form.area_group}");
  assert.ok(!groupComponents.some((component) => component.type === "TextInput"));
  assert.ok(!groupComponents.some((component) => component.type === "Form"));

  const resultsScreen = flow.screens.find((screen) => screen.id === "ORDER_AREA_RESULTS");
  const components = resultsScreen.layout.children;
  const area = components.find((component) => component.name === "area");
  const footer = components.find((component) => component.type === "Footer");

  assert.equal(area["data-source"], "${data.areas}");
  assert.equal("on-select-action" in area, false);
  assert.equal(footer["on-click-action"].name, "data_exchange");
  assert.equal(footer["on-click-action"].payload.event, "select_area");
  assert.equal(footer["on-click-action"].payload.area_group, "${data.area_group}");
  assert.ok(!components.some((component) => component.type === "TextInput"));
  assert.ok(!components.some((component) => component.type === "Form"));

  const locations = Array.from({ length: 425 }, (_, index) => ({ name: `Location ${index + 1}` }));
  const first = buildWhatsAppFlowAreaPage(locations, 0);
  assert.equal(WHATSAPP_FLOW_AREA_PAGE_SIZE, 180);
  assert.equal(first.areas.length, 181);
  assert.equal(first.areas.at(-1).id, "__flow_areas_next__");
  assert.match(first.hint, /Locations 1–180 of 425/);
});

test("delivery address inputs use supported init-values outside a Form", () => {
  const deliveryScreen = flow.screens.find((screen) => screen.id === "ORDER_DELIVERY");
  const components = deliveryScreen.layout.children;

  assert.equal(
    components.find((component) => component.name === "recipient_name")["init-value"],
    "${data.recipient_name}",
  );
  assert.ok(!components.some((component) => component.type === "Form"));
  assert.ok(components.some((component) => component.type === "TextInput" && "init-value" in component));
});

test("the endpoint rejects unknown, backward, and non-entry INIT screens", () => {
  assert.throws(
    () => assertWhatsAppFlowResponseAllowed(
      { action: "INIT" },
      { screen: "ORDER_DELIVERY" },
    ),
    /INIT must return ORDER_ITEM/,
  );
  assert.throws(
    () => assertWhatsAppFlowResponseAllowed(
      { action: "data_exchange", screen: "ORDER_DELIVERY" },
      { screen: "ORDER_AREA_RESULTS" },
    ),
    /cannot route from ORDER_DELIVERY to ORDER_AREA_RESULTS/,
  );
  assert.throws(
    () => assertWhatsAppFlowResponseAllowed(
      { action: "data_exchange", screen: "ORDER_ITEM" },
      { screen: "ORDER_ITEM_ADDED" },
    ),
    /unknown screen: ORDER_ITEM_ADDED/,
  );
});

