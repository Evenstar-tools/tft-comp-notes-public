import handler from "vinext/server/fetch-handler";
import { publicReadPath } from "./domain/public-read.ts";
import { libraryRead, searchRead } from "./domain/cloudflare-reads.mjs";
import routes from "./.home-guides/routes.json";
import terms from "./.home-guides/terms.json";

const guides = new Set(routes);
const searches = new Map(terms.map((term, i) => ["/api/search/common/" + encodeURIComponent(term), i]));

// Only the anonymous HTML view is interchangeable with a build-time document.
// Flight, actions, custom filters and session traffic must reach vinext.
function snapshot(request) {
  const { headers } = request;
  if (request.method !== "GET" || headers.has("authorization") || headers.has("rsc") ||
      headers.has("next-router-state-tree") || headers.get("accept")?.includes("text/x-component") ||
      /(?:^|;\s*)tft_(?:owner_)?session=/.test(headers.get("cookie") ?? "")) return;
  const url = new URL(request.url);
  const index = searchRead(url, searches);
  if (index !== undefined) return "/_tft/search/" + index + ".json";
  if (url.pathname === "/api/guides/catalog") return "/_tft/catalog.json";
  const library = libraryRead(url);
  if (library) return "/_tft/library/" + library + ".html";
  const dest = publicReadPath(url.pathname, url.searchParams, guides);
  if (dest) return "/_tft" + dest + ".html";
}

export default {
  ...handler,
  async fetch(request, env, ctx) {
    const path = snapshot(request);
    if (path && env.ASSETS && !env.TFT_RENDERING) {
      const asset = await env.ASSETS.fetch(new URL(path, request.url).href);
      if (asset.ok) {
        const headers = new Headers(asset.headers);
        headers.set("Cache-Control", "private, no-cache");
        headers.set("Vary", "Accept, RSC, Cookie");
        headers.set("Content-Type", path.endsWith(".json") ? "application/json; charset=utf-8" : "text/html; charset=utf-8");
        return new Response(asset.body, { headers });
      }
    }
    return handler.fetch(request, env, ctx);
  },
};
