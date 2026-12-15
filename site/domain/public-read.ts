// A narrow list of equivalent visitor URLs. Leave every unrecognized query
// (owner tools, source / return links, filters, posters, historical data) intact.
export const publicHomeQueries = {
  home: {}, recommended: { sort: "recommended" }, archive: { sort: "category" },
  latest: { sort: "latest" }, tiers: { view: "tier-wall" }, trends: { view: "comp-trends" },
} as const;

export const publicSlug = /^[a-z0-9][a-z0-9-]{0,79}$/;

export function publicReadPath(pathname: string, params: URLSearchParams) {
  const fields = [...params].filter(([key]) => key !== "rum_ignore" && !key.startsWith("utm_"));
  if (pathname === "/") {
    for (const [page, query] of Object.entries(publicHomeQueries)) {
      const keys = Object.entries(query);
      if (fields.length === keys.length && keys.every(([key, value]) => params.get(key) === value)) {
        return "/read/home/" + page;
      }
    }
    return;
  }
  if (pathname.startsWith("/guides/")) {
    const id = pathname.slice("/guides/".length);
    if (!publicSlug.test(id)) return;
    if (!fields.length) return "/read/guide/" + id;
    const team = params.get("team");
    if (fields.length === 1 && team && publicSlug.test(team)) return "/read/guide/" + id + "/" + team;
    return;
  }
  if (fields.length) return;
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
