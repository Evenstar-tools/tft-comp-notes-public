// Only reconstruct public reading links. Never copy a return URL, an invitation,
// a login callback or private workspace data into the list of previous pages.
const publicPages = new Map([
  ["/", "阵容笔记"], ["/traits", "羁绊"], ["/heroes", "英雄"], ["/augments", "海克斯"],
  ["/combos", "凑羁绊"], ["/traits/medley", "合奏组合"], ["/updates", "版本更新"],
  ["/emblems", "转职"], ["/items", "装备"], ["/find", "站内搜索"],
]);
const readingKeys = new Set([
  "across", "team", "trait", "tier", "unit", "item", "group", "mode", "view", "entry", "category", "scope",
  "augment", "kind", "rating", "style", "limit", "cost", "metric", "sort", "direction", "order", "q",
  "stats", "stars", "gear", "gearSort", "board", "parts", "wearer", "hand", "lineup", "maxCost",
  "replace", "stage", "flex", "guide", "unlock", "lobby", "candidate", "medley", "rarity", "round", "tab", "seven", "builds", "exclude",
]);

export type DesktopVisit = { href: string; area: string; title: string; top: number };

export function readingVisit(path: string, title: string, top: number): DesktopVisit | undefined {
  if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\") || path.length > 4096) return;
  const url = new URL(path, "https://site.invalid");
  const area = /^\/guides\/[a-zA-Z0-9_-]+$/.test(url.pathname) ? "攻略" : publicPages.get(url.pathname);
  if (!area || url.origin !== "https://site.invalid" || /^(站主|站主登录)$/.test(url.searchParams.get("q")?.trim() ?? "")) return;
  const query = new URLSearchParams();
  for (const [key, value] of url.searchParams) {
    if (["token", "code", "feishu", "invite", "password", "owneredit"].includes(key.toLowerCase())) return;
    if (readingKeys.has(key) && value.length <= 512) query.set(key, value);
  }
  const href = url.pathname + (query.size ? "?" + query : "");
  const label = query.get("q") || title.trim() || area;
  return { href, area, title: label.slice(0, 56), top: Number.isFinite(top) ? Math.max(0, Math.round(top)) : 0 };
}
