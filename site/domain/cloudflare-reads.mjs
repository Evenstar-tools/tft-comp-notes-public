// Cloudflare's public build also covers the unfiltered libraries and the
// dedicated hero-augment listing used by older links. Never discard filters.
export const libraryReads = new Map([
  ["/?view=hero-augments", "hero-augments"],
  ["/heroes", "heroes"],
  ["/traits", "traits"],
  ["/items", "items"],
  ["/augments", "augments"],
]);

export function libraryRead(url) {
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
