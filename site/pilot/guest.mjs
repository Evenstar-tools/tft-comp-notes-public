// Preview only: serve static assets directly and pass application routes to the site Worker.
import worker from "../cloudflare-worker.mjs";

export default {
  async fetch(request, env, ctx) {
    const path = new URL(request.url).pathname;
    if (new URL(request.url).origin !== env.GUEST_ORIGIN) return new Response(null, { status: 403 });
    if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });
    if (path.startsWith("/assets/") || path.startsWith("/_next/") || path.startsWith("/_tft/") ||
        /\.(ico|png|webp|svg|css|js|woff2)$/.test(path)) return env.ASSETS.fetch(request);
    return worker.fetch(request, env, ctx);
  },
};
