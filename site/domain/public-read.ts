// A narrow list of equivalent visitor URLs. Leave every unrecognized query
// (owner tools, source / return links, filters, posters, historical data) intact.
export const publicHomeQueries = {
  home: {}, recommended: { sort: "recommended" }, archive: { sort: "category" },
  latest: { sort: "latest" }, tiers: { view: "tier-wall" }, trends: { view: "comp-trends" },
} as const;

export const publicSlug = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function publicReadPath(pathname: string, params: URLSearchParams, guideRoutes: ReadonlySet<string>) {
  if (pathname !== "/" && !pathname.startsWith("/guides/") &&
      pathname !== "/combos" && pathname !== "/traits/medley" && pathname !== "/updates") return;
  // Some edge URLSearchParams implementations lack Symbol.iterator. Count
  // every occurrence, including duplicate keys, before sharing a response.
  if (typeof params?.forEach !== "function") return;
  let fieldCount = 0;
  params.forEach((_value, key) => {
    if (key !== "rum_ignore" && !key.startsWith("utm_")) fieldCount++;
  });
  if (pathname === "/") {
    for (const [page, query] of Object.entries(publicHomeQueries)) {
      const keys = Object.entries(query);
      if (fieldCount === keys.length && keys.every(([key, value]) => params.get(key) === value)) {
        return "/read/home/" + page;
      }
    }
    return;
  }
  if (pathname.startsWith("/guides/")) {
    const id = pathname.slice("/guides/".length);
    if (!publicSlug.test(id)) return;
    const team = params.get("team");
    if (fieldCount && (fieldCount !== 1 || !team || !publicSlug.test(team))) return;
    const key = team ? id + "/" + team : id;
    return guideRoutes.has(key) ? "/read/guide/" + key : undefined;
  }
  if (fieldCount) return;
  if (pathname === "/combos") return "/read/tools/combos";
  if (pathname === "/traits/medley") return "/read/tools/medley";
  if (pathname === "/updates") return "/read/tools/updates";
}

export function visitorPathname(path: string) {
  if (path.startsWith("/read/home/")) return "/";
  if (path.startsWith("/read/guide/")) return "/guides/" + path.split("/")[3];
  if (path === "/read/tools/medley") return "/traits/medley";
  if (path.startsWith("/read/tools/")) return "/" + path.split("/")[3];
  return path;
}
