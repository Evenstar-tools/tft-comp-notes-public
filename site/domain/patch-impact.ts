import type { CompTrendHistory } from "./comp-trends.ts";
import { guideFamilyMinGames } from "./guide-family-stats.ts";
import { sameEdition } from "./version-updates.ts";
import { normalizeRank, rankFromUrl } from "./rank-scope.mjs";

type Batch = CompTrendHistory["batches"][number];
type Series = CompTrendHistory["series"][number];
export type Sample = Series["points"][number] & { at: string; pick: number | null };
export type ImpactComparison = Pick<Series, "sectionId" | "teamId" | "carryIds" | "name"> & {
  clusterId: string;
  before: Sample;
  first: Sample;
  third?: Sample;
  latest: Sample;
};
type Scope = { seasonId: string; queue: string; build: string; label: string; effectiveAt: string; tierFilter: string[] };
export const hour = 3600000;
export const day = 24 * hour;

export function verifiedDay(batch: Batch, rank: string) {
  const at = Date.parse(batch.capturedAt), end = Date.parse(batch.windowEnd ?? batch.capturedAt);
  const start = batch.windowStart == null ? end - day : Date.parse(batch.windowStart);
  const from = Date.parse(batch.effectiveAt ?? "");
  const urlRank = rankFromUrl(batch.statsUrl ?? "");
  const params = batch.statsUrl && URL.canParse(batch.statsUrl) ? new URL(batch.statsUrl).searchParams : undefined;
  if (batch.statsUrl && (!params || params.get("queue") !== "1100" || params.get("days") !== "1")) return false;
  return batch.windowDays === 1 && !!batch.model && !!rank && !!batch.build &&
    normalizeRank(batch.rank ?? urlRank) === rank && (!urlRank || urlRank === rank) &&
    Number.isFinite(at) && end <= at && end >= at - 6 * hour &&
    end - start === day && start >= from;
}

export function measuredSample(batch: Batch, point?: Series["points"][number]): Sample | undefined {
  if (!point || !point.clusterId || !Number.isSafeInteger(point.games) || point.games < guideFamilyMinGames ||
      !Number.isFinite(point.mean) || point.mean < 1 || point.mean > 8 ||
      ![point.winRate, point.topFourRate].every(x => Number.isFinite(x) && x >= 0 && x <= 1) ||
      point.winRate > point.topFourRate || (batch.totalFinishes != null && (!Number.isSafeInteger(batch.totalFinishes) || point.games > batch.totalFinishes))) return;
  return { ...point, at: batch.windowEnd ?? batch.capturedAt,
    pick: batch.totalFinishes && batch.totalFinishes > 0 ? point.games / batch.totalFinishes : null };
}

// Use one real snapshot per checkpoint. Rolling daily batches overlap and must not be summed.
export function patchComparisons(history: CompTrendHistory, patch: Scope): ImpactComparison[] {
  if (history.version !== 1 || !sameEdition(history.seasonId, patch.seasonId) || patch.queue !== "1100" ||
      !["RANKED", "1100", "RANKED_TFT"].includes(history.queue) || history.scope !== "international") return [];
  const start = Date.parse(patch.effectiveAt), rank = normalizeRank(patch.tierFilter);
  if (!Number.isFinite(start) || !rank) return [];
  const time = (b: Batch) => Date.parse(b.windowEnd ?? b.capturedAt);
  const batches = history.batches.filter(b => verifiedDay(b, rank)).sort((a, b) => time(a) - time(b));
  const before = batches.filter(b => Date.parse(b.capturedAt) <= start && time(b) >= start - day).at(-1);
  if (!before || before.patch === patch.label || before.build === patch.build) return [];
  const current = batches.filter(b => b.patch === patch.label && b.build === patch.build &&
    Date.parse(b.effectiveAt ?? "") === start && time(b) >= start + day);
  const first = current.find(b => time(b) < start + day + 12 * hour);
  const third = current.find(b => time(b) >= start + 3 * day && time(b) < start + 3 * day + 12 * hour);
  const latest = current.at(-1);
  if (!first || !latest || current.some(b => b.model !== before.model)) return [];
  return history.series.flatMap(s => {
    const points = new Map(s.points.map(p => [p.batchId, p]));
    const one = (b: Batch) => measuredSample(b, points.get(b.id));
    const pre = one(before), next = one(first), last = one(latest);
    if (!pre || !next || !last || String(next.clusterId) !== String(pre.clusterId) ||
        String(last.clusterId) !== String(pre.clusterId) ||
        current.some(b => points.has(b.id) && String(points.get(b.id)?.clusterId) !== String(pre.clusterId))) return [];
    return [{ sectionId: s.sectionId, teamId: s.teamId, carryIds: s.carryIds, name: s.name,
      clusterId: String(pre.clusterId), before: pre, first: next, third: third && one(third), latest: last }];
  });
}
