import { guideReturnSource, isWechatSource, publicReadPath, publicSlug } from "./public-read.ts";
import { validHomeReturn } from "../lib/home-position.ts";
import gear from "../data/conditional-gear-unit-ids.json" with { type: "json" };

// These exact missing paths previously loaded the whole app just to render a 404.
// Existing files are served before the Worker. Never match a directory or a query.
const missingPaths = new Set([
  "/manyvoices/zh", "/manyvoices", "/Alvin9999/https/fanfan1.net/daohang", "/officialsite",
  "/assets/fire_admin/images/logo.png", "/assets/images/logo-cn-vpnweb.png",
  "/assets/index/kuailian/image/favicon.ico", "/details/images/favicon.ico",
  "/images/favicon-196x196.png", "/img/logo_512.png", "/static/icon/bjch.png",
]);

const browserFilters = ["gear", "gearUnit", "q", "scope", "exclude", "rec", "rating", "category", "cost", "style", "limit",
  "metric", "direction", "fromItem", "layout", "trend"];
const guideDisplayFields = new Set([...browserFilters, "unit", "trait", "order", "sort", "view"]);

// Only the public home and guide pages ignore these attribution tags. Never
// rewrite the actual request, a team selector, or a nested return URL.
const attribution = new Set(["ref", "ref_src", "referrer", "source", "spm", "srsltid", "msclkid", "yclid",
  "ttclid", "dclid", "gbraid", "wbraid", "igshid", "mc_cid", "mc_eid", "share_source",
  "share_medium", "share_plat", "share_session_id", "share_tag", "share_from", "share_token",
  "timestamp", "unique_k", "bbid", "bilifrom", "buvid", "is_story_h5", "mid", "plat_id"]);

// A shared family can select a different lead after a stats update. The public
// Worker ships those stats and its documents together on every build.
export function cloudflareGuideRoutes(routes) {
  const guides = new Set(routes);
  for (const route of routes) guides.add(route.split("/")[0]);
  // Render these retired URLs with Guide itself at build time. Its fallback
  // board can differ from the default on the same guide without a team.
  for (const route of ["hyperpop-ziggs/lv5", "hyperpop-ziggs/lv6-4-lead",
    "hyperpop-ziggs/lv9-4-lead", "choreo-ahri/95-lv9"]) {
    if (guides.has(route.split("/")[0])) guides.add(route);
  }
  return guides;
}

export const libraryReads = new Map([
  ["/?view=hero-augments", "hero-augments"],
  ["/heroes", "heroes"],
  ["/traits", "traits"],
  ["/items", "items"],
  ["/augments", "augments"],
  ["/emblems", "emblems"],
]);

export function libraryRead(url) {
  // These three force-static pages read the selection from the browser URL.
  if (["/heroes", "/traits", "/items"].includes(url.pathname)) return libraryReads.get(url.pathname);
  const params = new URLSearchParams(url.searchParams);
  params.delete("rum_ignore");
  const key = url.pathname + (params.size ? "?" + params : "");
  return libraryReads.get(key);
}

export function searchRead(url, searches) {
  if (url.pathname !== "/api/search") return searches.get(url.pathname);
  const params = new URLSearchParams(url.searchParams);
  params.delete("rum_ignore");
  if (params.size === 1 && params.has("q")) {
    return searches.get("/api/search/common/" + encodeURIComponent(params.get("q")));
  }
}

// A pasted return URL can leak library filters into the outer query.
// Only discard the single, display-only fields ignored by these pages.
function dropLibraryFilters(params) {
  const view = params.get("view");
  if (params.getAll("view").length === 1 && ["component", "completed", "all", "craft", "radiant"].includes(view)) {
    params.delete("view");
  }
  for (const key of ["unit", "trait", "order"]) {
    if (params.getAll(key).length === 1) params.delete(key);
  }
}

// Guide reads its board, stage, flex, poster, stats and return link separately.
// Only strip single display fields and numeric cache busters from the lookup.
// Never change request.url or let arbitrary query keys select a shared file.
function guideDisplayField(key, params) {
  return guideDisplayFields.has(key) ||
    ((key === "_" || key === "ts" || key === "t") && /^(?:\d{10}|\d{13})$/.test(params.get(key)));
}

// Only normalize the snapshot lookup. The original URL still carries tracking
// data and may contain a real in-site return link in "from".
function dropShareTags(params, guide) {
  for (const key of ["vd_source", "spm_id_from", "fbclid", "gclid"]) params.delete(key);
  const from = params.getAll("from");
  if (guide) {
    const back = guideReturnSource(from);
    if (from.length === 2 && back) params.set("from", back);
  } else if (from.length === 1 && isWechatSource(from[0])) params.delete("from");
  const installed = params.getAll("isappinstalled");
  if (installed.length === 1 && (installed[0] === "0" || installed[0] === "1")) params.delete("isappinstalled");
}

function publicWorker(env) {
  return !env.DATABASE_URL && !env.OWNER_ACCESS_CODE && !env.OWNER_SESSION_SECRET;
}

function plainRead(request, url) {
  const { headers, method } = request;
  return (method === "GET" || method === "HEAD") && !headers.has("authorization") &&
    !headers.has("rsc") && !headers.has("next-router-state-tree") && !headers.has("next-action") &&
    !headers.get("accept")?.includes("text/x-component") &&
    !url.searchParams.has("ownerEdit") && !url.searchParams.has("_rsc");
}

// Match only the public path form of gearBuildUrl. The query API handles
// historic windows and locked items and must keep its original validation.
export function gearRoute(request, env, url = new URL(request.url)) {
  const match = /^\/api\/gear-builds\/(top|table)\/([a-z0-9-]+)\/([123])$/.exec(url.pathname);
  if (!match || !publicWorker(env) || !plainRead(request, url) || !Object.hasOwn(gear.units, match[2])) return;
  if (url.search && !(url.searchParams.size === 1 && url.searchParams.get("rum_ignore") === "1")) return;
  return { view: match[1], unit: match[2], stars: match[3] };
}

export function snapshot(request, env, guides, searches, redirects, url = new URL(request.url)) {
  if (!plainRead(request, url)) return;
  // Credentials from the retired host have no meaning on the public-only Worker.
  const publicOnly = publicWorker(env);
  if (!publicOnly && /(?:^|;\s*)tft_(?:owner_)?session=/.test(request.headers.get("cookie") ?? "")) return;
  const { pathname, searchParams: params } = url;
  if (publicOnly && missingPaths.has(pathname)) {
    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  const index = searchRead(url, searches);
  if (index !== undefined) return "/_tft/search/" + index + ".json";
  if (pathname === "/api/guides/catalog") return "/_tft/catalog.json";
  if (publicOnly && pathname === "/api/session") return "/_tft/session.json";
  params.delete("rum_ignore");
  const visitorGuide = publicOnly && pathname.startsWith("/guides/");
  const visitorPage = visitorGuide || (publicOnly && pathname === "/");
  for (const key of [...params.keys()]) {
    const ignored = (visitorPage && attribution.has(key)) || (visitorGuide && guideDisplayField(key, params));
    if (key.startsWith("utm_") || (ignored && params.getAll(key).length === 1)) params.delete(key);
  }
  if (publicOnly) {
    if (!pathname.startsWith("/api/") && params.size) dropShareTags(params, pathname.startsWith("/guides/"));
    if (/^\/guides\/notes-[a-z0-9]+-[0-9a-f]{8}$/.test(pathname)) return "/_tft/read/created.html";
    const use = /^\/api\/item-guide-uses\/([\w-]+)$/.exec(pathname);
    if (use && !params.size) return "/_tft/source/packed-"+use[1]+".json";
    const item=params.get("item"),unit=params.get("unit");
    if (pathname==="/api/item-guide-uses" && item && /^[\w-]+$/.test(item) &&
        [...params.keys()].every(k=>k==="item"||k==="packed"))
      return "/_tft/source/"+(params.get("packed")==="1"?"packed-":"uses-")+item+".json";
    if (pathname==="/api/hero-guides" && params.size===1 && unit && /^[\w-]+$/.test(unit))
      return "/_tft/source/hero-"+unit+".json";
    if (pathname === "/api/guides/compare" && !params.size) return "/_tft/compare.json";
    if (pathname === "/editor" && params.size === 1 && params.get("import") === "roster") {
      return "/_tft/read/tools/roster.html";
    }
    // The public editor reads combo inputs in the browser. In particular,
    // team and copy must still reach the legacy owner redirect.
    if (pathname === "/editor" && [...params.keys()].every(key =>
      ["combo", "from", "plan"].includes(key) && params.getAll(key).length === 1)) {
      return "/_tft/read/tools/editor.html";
    }
    if (pathname.startsWith("/guides/") && params.size) {
      // Some copied HTML links contain a literal "&amp;from=" instead of "&from=".
      if (params.getAll("amp;from").length === 1 && !params.has("from")) params.delete("amp;from");
      // Old UUID links from the homepage redirect to a *built* destination.
      // Reuse Guide's validation and keep this visitor's return path out of cache.
      if (redirects && params.size === 2 && params.has("team") && params.has("from")) {
        const target = redirects.get(pathname + "?team=" + params.get("team"));
        const from = target && validHomeReturn(params.get("from"));
        if (from) return new Response(null, { status: 308, headers: {
          Location: target + "&" + new URLSearchParams({ from }), "Cache-Control": "private, no-store",
        } });
      }
      // Other return links, stages and posters still need app validation.
      if (redirects && params.size === 1 && params.has("team")) {
        const team = params.get("team");
        const target = redirects.get(pathname + "?team=" + team);
        if (target) return new Response(null, { status: 308, headers: { Location: target } });
        // During a rollout a link may reach the previous build. Guide with a
        // non-existing team shows the first board, not necessarily the family lead.
        const id = pathname.slice("/guides/".length);
        if (target === undefined && publicSlug.test(team) && /^lv[1-9]\d?(?:-[a-z0-9]+)*$/.test(team) &&
            publicSlug.test(id) && guides.has(id) && !guides.has(id + "/" + team)) return "/_tft/read/unlisted/" + id + ".html";
      }
    }
    const internal=/^\/read\/guide\/([\w-]+(?:\/[\w-]+)?)$/.exec(pathname);
    if (internal && guides.has(internal[1]) && !params.size) return "/_tft"+pathname+".html";
  }
  if (pathname === "/api/trait-guides" && !params.size) return "/_tft/trait-guides.json";
  const library = libraryRead(url);
  if (library) return "/_tft/library/" + library + ".html";
  if (pathname === "/updates" && params.size === 1 && publicSlug.test(params.get("entry") ?? "")) {
    return "/_tft/updates/" + params.get("entry") + ".html";
  }
  // The browser validates and restores the return link. Never put it in a shared asset.
  if (pathname.startsWith("/guides/") && params.getAll("from").length === 1) params.delete("from");
  if (pathname === "/combos") return "/_tft/read/tools/combos.html";
  if (pathname === "/" && publicOnly) {
    // Opening a compact list row lives in browser history. Keep the actual URL unchanged.
    if (params.get("layout") === "compact" && params.getAll("layout").length === 1 &&
        params.getAll("peek").length === 1 && /^[\w-]{1,160}$/.test(params.get("peek"))) {
      params.delete("peek");
      if (params.getAll("stage").length === 1 && /^[\w-]{1,80}$/.test(params.get("stage"))) params.delete("stage");
    }
    dropLibraryFilters(params);
    // GuideList applies these filters from the address bar using its history navigation logic.
    for (const key of browserFilters) {
      if (params.getAll(key).length === 1) params.delete(key);
    }
    if (params.get("sort") === "mean" && params.getAll("sort").length === 1) params.delete("sort");
    if (params.get("view") === "hero-augments" && params.size === 1) return "/_tft/library/hero-augments.html";
  }
  const dest = publicReadPath(pathname, params, guides);
  if (dest) return "/_tft" + dest + ".html";
}
