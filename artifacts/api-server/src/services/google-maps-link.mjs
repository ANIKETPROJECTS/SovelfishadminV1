const shortHosts = new Set(["maps.app.goo.gl", "goo.gl"]);
const destinationHosts = new Set(["www.google.com", "maps.google.com", "www.google.co.in", "maps.google.co.in"]);

function validateUrl(value, shortOnly = false) {
  let url;
  try { url = new URL(value); } catch { throw new Error("Invalid Google Maps link."); }
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !(shortHosts.has(url.hostname) || (!shortOnly && destinationHosts.has(url.hostname)))) {
    throw new Error("Only Google Maps links are supported.");
  }
  if (url.hostname === "goo.gl" && !url.pathname.startsWith("/maps/")) throw new Error("Only Google Maps links are supported.");
  if (destinationHosts.has(url.hostname) && !url.pathname.startsWith("/maps")) throw new Error("Only Google Maps links are supported.");
  return url;
}

export async function expandGoogleMapsLink(value, fetchImpl = fetch) {
  if (typeof value !== "string" || value.length > 2048) throw new Error("Invalid Google Maps link.");
  let url = validateUrl(value, true);
  const signal = AbortSignal.timeout(8000);
  for (let i = 0; i < 4; i++) {
    const response = await fetchImpl(url, { redirect: "manual", signal, headers: { "User-Agent": "Mozilla/5.0" } });
    const location = response.headers.get("location");
    await response.body?.cancel();
    if (response.status < 300 || response.status >= 400 || !location) throw new Error("Google Maps did not return a location.");
    url = validateUrl(new URL(location, url).href);
    if (destinationHosts.has(url.hostname)) return url.href;
  }
  throw new Error("Google Maps link has too many redirects.");
}
