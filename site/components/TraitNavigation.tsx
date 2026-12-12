import "./trait-navigation.css";

const pages = { "/traits": "羁绊速查", "/traits/medley": "合奏组合", "/combos": "史密奇解锁" };
const guideKeys = ["guide", "team", "trait", "tier", "lookup"];

// Keep the guide context out of the solver input sent to the editor.
export function plannerLocation(plan: string, search: string) {
  const params = new URLSearchParams(plan.split("?")[1]);
  const origin = new URLSearchParams(search);
  for (const key of guideKeys) {
    const value = origin.get(key);
    if (value) params.set(key, value);
  }
  return "/combos" + (params.size ? "?" + params : "");
}

export function TraitNavigation({ current, search, group, lookup }: {
  current: keyof typeof pages; search?: string; group?: number; lookup?: string;
}) {
  const source = new URLSearchParams(search);
  function href(path: string) {
    const params = new URLSearchParams();
    for (const key of [...guideKeys, "hand", "crown", "unlocked", "emblems", "keepMedley", "fourCost"]) {
      const value = source.get(key);
      if (value) params.set(key, value);
    }
    const number = current === "/traits" ? source.get("medley") : group;
    if (number) params.set(path === "/traits/medley" ? "group" : "medley", String(number));
    if (current === "/traits") {
      if (lookup) params.set("lookup", lookup);
      else {
        params.delete("lookup");
        params.delete("trait");
        params.delete("tier");
      }
    }
    if (path === "/traits" && source.has("lookup")) {
      params.set("q", source.get("lookup")!);
      params.delete("lookup");
    }
    return path + (params.size ? "?" + params : "");
  }
  return <nav className="trait-navigation" aria-label="羁绊工具">
    {Object.entries(pages).map(([path, name]) => path === current
      ? <h1 key={path} aria-current="page">{name}</h1>
      : <a key={path} href={href(path)}>{name}</a>)}
  </nav>;
}
