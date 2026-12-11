import test from "node:test";
import assert from "node:assert/strict";
import { expandGoogleMapsLink } from "../src/services/google-maps-link.mjs";

test("expands Google Maps short links without following the destination", async () => {
  const result = await expandGoogleMapsLink("https://maps.app.goo.gl/abc", async () =>
    new Response(null, { status: 302, headers: { location: "https://www.google.com/maps/place/X/@19.1,72.9,17z" } }));
  assert.match(result, /@19\.1,72\.9/);
});

test("refuses non-Google hosts, credentials, ports and redirects to private endpoints", async () => {
  for (const url of ["https://maps.app.goo.gl.evil.test/a", "http://maps.app.goo.gl/a", "https://user@maps.app.goo.gl/a", "https://maps.app.goo.gl:444/a"]) {
    await assert.rejects(expandGoogleMapsLink(url, async () => { throw new Error("must not fetch"); }));
  }
  await assert.rejects(expandGoogleMapsLink("https://maps.app.goo.gl/abc", async () =>
    new Response(null, { status: 302, headers: { location: "http://127.0.0.1/private" } })));
});
