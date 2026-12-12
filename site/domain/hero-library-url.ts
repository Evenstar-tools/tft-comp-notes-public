// Query keys that change what the hero page shows; see domain/url-pending.ts.
export const heroDetailKeys = ["board", "stars", "gear", "gearSort"];
export const heroLibraryUrlKeys = ["unit", "tab", "q", "cost", "trait", "tier", "unlock", "view", "augment", "stats", ...heroDetailKeys];

export function heroGearFilters(params: URLSearchParams, lockable: ReadonlySet<string>, limit: number) {
  const star = params.get("stars");
  const sort = params.get("gearSort");
  const gear = params.get("gear");
  const ids = [...new Set(gear?.split(",").filter(id => lockable.has(id)))].slice(0, limit);
  return {
    stars: star === "1" || star === "3" ? Number(star) : 2,
    sort: sort === "mean" || sort === "placementDelta" ? sort : "games",
    // Missing gear chooses a default. An explicit clear must stay empty on reload.
    ids: gear === "none" ? [] : ids.length ? ids : undefined,
  } as const;
}

export function heroGearLink(unit: string, stars: number, gear: string[], sort: string, period?: string) {
  const query = new URLSearchParams({ unit, stars: String(stars), gear: gear.join(",") || "none" });
  if (sort !== "games") query.set("gearSort", sort);
  if (period) query.set("stats", period);
  return "/heroes?" + query + "#hero-gear";
}
