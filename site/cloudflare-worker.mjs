import { publicChanges } from "./pilot/public.mjs";
import { cloudflareGuideRoutes, gearRoute, snapshot } from "./domain/cloudflare-reads.mjs";
import routes from "./.home-guides/routes.json";
import moved from "./.home-guides/redirects.json";
import terms from "./.home-guides/terms.json";

const guides = cloudflareGuideRoutes(routes);
const redirects = new Map(moved);
const searches = new Map(terms.map((term, i) => ["/api/search/common/" + encodeURIComponent(term), i]));

export default {
  async fetch(request, env, ctx) {
    const url=new URL(request.url);
    if(url.pathname==="/api/public/changes"){
      if(!env.LIVE) return publicChanges(request, env.PUBLISHED);
      const headers={"Cache-Control":"no-store","Content-Type":"application/json","Access-Control-Allow-Origin":"https://admin.tftnotes.com"};
      if(request.method!=="GET" || url.search!=="?edition=s19-live")return new Response("{}",{status:400,headers});
      try {return new Response(await env.LIVE.releases("s19-live"),{headers});}
      catch {return new Response("{}",{status:503,headers});}
    }
    if (env.ASSETS && !env.TFT_RENDERING) {
      if (url.pathname.startsWith("/api/gear-builds/")) {
        const params = gearRoute(request, env, url);
        if (params) {
          // Reuse the route's query validation, live cohort cache and payload.
          // Avoid importing the application on a cold, single-unit lookup.
          const { GET } = await import("./app/api/gear-builds/[view]/[unit]/[stars]/route.ts");
          let result;
          try {
            result = await GET(request, { params: Promise.resolve(params) });
          } catch {
            result = Response.json({ error: "暂时读不到 MetaTFT 配装数据，请重试。" }, { status: 502 });
          }
          const headers = new Headers(result.headers);
          headers.set("Cache-Control", result.ok ? "s-maxage=300, stale-while-revalidate" : "no-store");
          return new Response(request.method === "HEAD" ? null : result.body, { status: result.status, headers });
        }
      }
      const path = snapshot(request, env, guides, searches, redirects, url);
      if (path instanceof Response) return path;
      if (path) {
        const asset = await env.ASSETS.fetch(new URL(path, request.url).href);
        if (asset.ok) {
          const headers = new Headers(asset.headers);
          headers.set("Cache-Control", (path === "/_tft/session.json" || path === "/_tft/compare.json") ? "no-store" : "private, no-cache");
          headers.set("Vary", "Accept, RSC, Cookie");
          headers.set("Content-Type", path.endsWith(".json") ? "application/json; charset=utf-8" : "text/html; charset=utf-8");
          return new Response(request.method === "HEAD" ? null : asset.body, { headers });
        }
      }
    }
    // Keep the application and its data out of the public read path, including cold starts.
    const { default: handler } = await import("vinext/server/fetch-handler");
    return handler.fetch(request, env, ctx);
  },
};
