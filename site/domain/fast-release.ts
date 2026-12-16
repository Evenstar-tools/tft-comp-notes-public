import current from "../data/current-patch.json" with { type: "json" };
import bundled from "../data/guide-family-stats.json" with { type: "json" };
import bindings from "../data/guide-family-map.json" with { type: "json" };
import { normalizeRank, rankFromUrl } from "./rank-scope.mjs";
import { isolationCapacity } from "../scripts/refresh-cohort.mjs";
import type { GuideFamilySnapshot } from "./guide-family-stats";
import type { CompTrendHistory } from "./comp-trends";

export type FastFamily = GuideFamilySnapshot & { model: number; previous?: GuideFamilySnapshot };
export type FastRelease = { family: FastFamily; trends: CompTrendHistory };
export const bundledFamily: FastFamily = bundled;
export const maxFastBytes = 2 * 1024 * 1024;
export const fastPaths = ["site/data/guide-family-stats.json", "site/data/comp-trends.json"] as const;

export function onlyFastChanges(paths: string[]) {
  return paths.length === fastPaths.length && fastPaths.every(path => paths.includes(path));
}

export function sameFastScope(family: FastFamily) {
  return family.build === current.build && family.seasonId === bundledFamily.seasonId &&
    family.queue === "RANKED" && family.model === bindings.model && family.patch === bundledFamily.patch &&
    family.days === current.patchWindowDays && family.statsUrl === bundledFamily.statsUrl &&
    family.sourceUrl === bundledFamily.sourceUrl && rankFromUrl(family.statsUrl) === normalizeRank(current.tierFilter);
}

const validTime = (value: unknown) => typeof value === "string" && /T.*Z$/.test(value) ? Date.parse(value) : NaN;

export function fastGuideFamily(family: FastFamily, sectionId: string): GuideFamilySnapshot {
  const { previous: _previous, isolatedBindings: _isolated, ...batch } = family;
  return {
    ...batch,
    rows: batch.rows.filter(row => row.sectionId === sectionId),
    smallSamples: batch.smallSamples?.filter(row => row.sectionId === sectionId),
    conditionStats: batch.conditionStats?.filter(row => row.sectionId === sectionId),
  };
}

// This is an extra guard at the receiver. The producer must first pass the full
// data integrity checks, declared changes, protected merge and board reconciliation.
export function verifyFastRelease(value: unknown, now = Date.now()): FastRelease {
  const pack = value as FastRelease;
  if (!pack?.family || !pack.trends || Object.keys(pack).length !== 2 || !sameFastScope(pack.family)) {
    throw new Error("快更版本、段位或窗口不符");
  }
  const { family, trends } = pack;
  const stamp = validTime(family.updatedAt);
  if (!Number.isFinite(stamp) || stamp <= validTime(bundledFamily.updatedAt) ||
      stamp > now + 300_000 || now - stamp > 14 * 3600_000) throw new Error("快更时间无效");
  const latest = trends.batches?.at(-1) as (CompTrendHistory["batches"][number] & { familyUpdatedAt?: string }) | undefined;
  if (!latest || trends.version !== 1 || !latest.id || latest.familyUpdatedAt !== family.updatedAt || latest.build !== current.build ||
      latest.patch !== family.patch || latest.model !== family.model || trends.queue !== family.queue ||
      latest.windowDays !== current.trendWindowDays || normalizeRank(latest.rank) !== normalizeRank(current.tierFilter) ||
      rankFromUrl(latest.statsUrl) !== normalizeRank(current.tierFilter) ||
      !Number.isFinite(validTime(latest.capturedAt)) ||
      trends.batches.slice(0, -1).some(batch => batch.id === latest.id ||
        !(validTime(batch.capturedAt) < validTime(latest.capturedAt))) ||
      Math.abs(validTime(latest.capturedAt) - stamp) > 900_000 ||
      !trends.series?.some(row => row.points.some(point => point.batchId === latest.id && point.games > 0))) {
    throw new Error("趋势和体系未成对更新");
  }
  const { count, limit } = isolationCapacity(family.isolatedBindings ?? [], bindings.rows);
  if (count > limit) throw new Error("快更超出隔离上限");
  const expected = new Map(bindings.rows.map(row => [String(row.clusterId), row]));
  const seen = new Set<string>();
  for (const row of [...family.rows, ...(family.smallSamples ?? [])]) {
    const id = String(row.clusterId);
    const match = expected.get(id);
    if (!match || seen.has(id) || match.sectionId !== row.sectionId || match.teamId !== row.teamId ||
        match.url !== row.url || JSON.stringify(match.carryIds) !== JSON.stringify(row.carryIds) ||
        Boolean(match.trendOnly) !== Boolean(row.trendOnly)) {
      throw new Error("快更体系绑定不符");
    }
    seen.add(id);
    const { places } = row as { places?: number[] };
    if ((family.rows.includes(row as FastFamily["rows"][number]) ? row.games < 100 : row.games >= 100) ||
        places?.length !== 8 || places.some(count => !Number.isSafeInteger(count) || count < 0) ||
        places.reduce((sum, count) => sum + count, 0) !== row.games ||
        (row.games > 0 && (row.mean === null || !Number.isFinite(row.mean) || row.winRate === null ||
          row.topFourRate === null || !Number.isFinite(row.winRate) || !Number.isFinite(row.topFourRate) ||
          Math.abs(places[0] / row.games - row.winRate) > 0.00001 ||
          Math.abs(places.slice(0, 4).reduce((a, b) => a + b, 0) / row.games - row.topFourRate) > 0.00001 ||
          Math.abs(places.reduce((sum, count, i) => sum + count * (i + 1), 0) / row.games - row.mean) > 0.00001))) {
      throw new Error("快更样本与名次不符");
    }
  }
  for (const row of family.isolatedBindings ?? []) {
    const id = String(row.clusterId);
    if (!expected.has(id) || seen.has(id)) throw new Error("快更隔离名单不符");
    seen.add(id);
  }
  if (!family.rows.length || seen.size !== expected.size) throw new Error("快更缺少体系");
  return pack;
}
