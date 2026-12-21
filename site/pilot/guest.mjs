// Preview only: serve static assets directly and pass application routes to the site Worker.
import { AsyncLocalStorage } from "node:async_hooks";
import worker from "../cloudflare-worker.mjs";
import { scope } from "../domain/position-pilot.ts";

// Vinext renders RSC and API requests through different header adapters. Keep published
// data on this request only and never accept it from a browser header.
const releases = new AsyncLocalStorage();
globalThis.__tftLocalReleases = releases;

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (new URL(request.url).origin !== env.GUEST_ORIGIN) return new Response(null, { status: 403 });
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    if (path.startsWith("/assets/") || path.startsWith("/_next/") || path.startsWith("/_tft/") ||
        /\.(ico|png|webp|svg|css|js|woff2)$/.test(path)) return env.ASSETS.fetch(request);
    // Only the loopback preview may switch from position-only snapshots to request-scoped
    // rendering. Never accept client-supplied release data, even from this machine.
    const affected = path === "/" || /^\/(?:search|find|heroes|items|traits|emblems|artifacts|guides\/(?:jazz-jinx|sample-block-1110)|api\/(?:search|guides|hero-guides|trait-guides|item-guide-uses|publication|teams))(?:\/|$)/.test(path);
    if (affected) {
      try {
        const change = await env.PUBLISHED.published(scope);
        if (change?.layout?.copy) {
          const res = await releases.run(change, () => worker.fetch(request, { ...env, TFT_RENDERING:"1" }, ctx));
          const response = new Response(res.body,res);
          response.headers.set("Cache-Control", "no-store");
          if (path === "/guides/jazz-jinx") response.headers.set("Access-Control-Allow-Origin",env.ADMIN_ORIGIN);
          return response;
        }
      } catch { /* Fall through to the unchanged snapshot. */ }
    }
    return worker.fetch(request, env, ctx);
  },
};
