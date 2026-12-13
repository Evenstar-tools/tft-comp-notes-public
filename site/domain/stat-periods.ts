import history from "../data/stats-history.json" with { type: "json" };
import { rankLabel } from "./rank-scope.mjs";

export type StatPeriod = {
  id: string;
  label: string;
  description: string;
  channel: "pbe" | "ranked";
  season: string;
  date: string;
  rank?: string;
  windowDays?: number;
  metaTft?: { patch: string; bPatch: string };
};

export const statPeriods = history as StatPeriod[];

export function statPeriodLabel(period: StatPeriod, options: StatPeriod[]) {
  // A mid-patch rank switch can leave two ranked archives with the same date and patch.
  if (period.channel !== "ranked" || !options.some(other => other.id !== period.id && other.label === period.label)) {
    return period.label;
  }
  return period.label.replace(/^正式服 /, "") + " · " + rankLabel(period.rank).replace(/以上$/, "+");
}

export function getStatPeriod(id: string | null | undefined) {
  return statPeriods.find(period => period.id === id);
}

export function withStatPeriod(href: string, id: string | undefined) {
  if (!id) return href;
  const [path, fragment] = href.split("#", 2);
  const [pathname, query] = path.split("?", 2);
  const params = new URLSearchParams(query);
  params.set("stats", id);
  return pathname + "?" + params + (fragment ? "#" + fragment : "");
}
