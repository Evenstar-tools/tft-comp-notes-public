import type { GuideFilters } from "./guide-reading.ts";

export const homeTabs = [
  { id: "recommended", label: "本版推荐", filters: { sort: "recommended" } },
  { id: "tier-wall", label: "梯队速览", filters: { view: "tier-wall" } },
  { id: "comp-trends", label: "气泡与趋势", filters: { view: "comp-trends" } },
  { id: "archive", label: "全部攻略", filters: { sort: "category" } },
] as const;

export type HomeTab = typeof homeTabs[number]["id"];
export type HomeOverviewView = "tier-wall" | "comp-trends";

export function isHomeOverview(view?: string): view is HomeOverviewView {
  return view === "tier-wall" || view === "comp-trends";
}

export function homeTab({ view, sort, category }: GuideFilters): HomeTab {
  if (isHomeOverview(view)) return view;
  return view === "hero-augments" || sort === "category" || sort === "mean" || sort === "latest" || category ? "archive" : "recommended";
}
