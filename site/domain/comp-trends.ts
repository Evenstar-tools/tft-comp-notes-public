import { patchReferences } from "../data/patch-notes.ts";
import { familyPickRate, type GuideFamilyBatch } from "./guide-family-stats.ts";
import { representativeRoster } from "./trend-roster.ts";
import { usedPopulation } from "./team.ts";
import { unitSearchNames } from "./unit-search.mjs";
import { canonicalGuidePath, guideAlias, guideBoardSearchAliases } from "./guide-slugs.ts";
import type { Season } from "./types";
import { displayGuideName, displayTraitNames } from "./trait-names.mjs";
import { versionUpdateLink } from "./version-updates.ts";
import { normalizeRank, rankFromUrl, rankLabel } from "./rank-scope.mjs";

type RankSample = { games: number; mean: number; topFourRate: number; winRate: number };
export type TrendReading = RankSample & { at: string; score: number; pickRate: number | null };
export type TrendStyle = "低费慢搜" | "84" | "95";
export type TrendBatch = { at: string; patch: string; rank: string; windowDays: number; model?: string | number };
export type TrendSample = TrendReading & {
  segment: string; clusterId?: string | number;
  board?: { name: string; href?: string; playstyle?: TrendStyle; image?: string; secondary?: string; costs: number[] };
};
export type TrendPoint = TrendSample & {
  patch: string; build?: string; rank?: string; sourceUrl?: string;
  previous?: TrendReading;
  intraday?: TrendSample[];
};
export type TrendMetric = "score" | "mean" | "pickRate" | "winRate" | "topFourRate";
export type TrendOrder = "value" | "up" | "down";
export type TrendTrack = {
  id: string; name: string; alias?: string; href?: string; image?: string; cost?: number; costs: number[];
  playstyle?: TrendStyle; secondary?: string; searchNames?: string[]; recommended: boolean; recommendedKey?: string; points: TrendPoint[];
};
export type TrendPatch = { at: string; label: string; href?: string };
export type TrendDiscovery = {
  id: string; name: string; at: string; kind: "新阵容" | "打法变化" | "分组记录";
  level?: number; units?: {name: string; image: string}[];
  patch: string; sampleScope?: string; reason: string; status?: string; href?: string; games?: number; mean?: number;
};
export type CompTrendModel = {
  scope: string; note?: string; currentPatchPending?: boolean;
  windowDays?: number; sampleRank?: string;
  snapshots?: (TrendBatch & { previousAt?: string })[];
  timeline?: TrendBatch[];
  days: string[]; tracks: TrendTrack[]; patches: TrendPatch[]; discoveries: TrendDiscovery[];
  rankChanges?: TrendPatch[];
};

type HistoryBatch = {
  id: string; capturedAt: string; patch: string; build: string | null; model?: number | string;
  windowDays: number; windowStart: string | null; windowEnd: string | null; effectiveAt?: string;
  totalFinishes?: number | null; familyUpdatedAt?: string;
  patchUrl?: string; sourceUrl?: string; statsUrl?: string; rank?: string;
};
type HistoryTrack = {
  id: string; sectionId: string; teamId?: string; name: string; carryIds: string[];
  points: (RankSample & { batchId: string; clusterId?: string | number })[];
};
type HistoryDiscovery = {
  id: string; batchId: string; name: string; kind: string; reason: string;
  clusterId?: string | number; status?: string; carryIds?: string[]; representativeIds?: string[];
  sectionId?: string; teamId?: string; href?: string; games?: number; mean?: number;
};
export type CompTrendHistory = {
  version: number; seasonId: string; set: string; queue: string; scope: string; source: string; sourceUrl: string;
  batches: HistoryBatch[]; series: HistoryTrack[]; discoveries: HistoryDiscovery[];
  families?: { name: string; members: string[] }[];
};
const dayMs = 86_400_000;
const trendDay = (date: string) => Math.floor(Date.parse(date) / dayMs);
const minBatchInterval = 3 * 3_600_000;
const batchRank = (batch: HistoryBatch) => normalizeRank(batch.rank ?? rankFromUrl(batch.statsUrl));

export function trendPatchLabel(label: string) {
  const version = label.split(" ")[0];
  return /^\d+\.\d+[a-z]+$/i.test(version) ? `${version} 热补` : version;
}

// Finishes 1–8 earn 10, 8, 7, 6, 3, 2, 1, 0. This is exactly recoverable
// from mean placement, top-four rate and win rate, without a placement histogram.
export function trendScore(sample: RankSample) {
  const earned = 8 - sample.mean + 2 * sample.topFourRate + sample.winRate;
  const lobbyAverage = 37 / 8;
  const reliability = Math.min(sample.games / 500, 1);
  return 100 + 100 * (earned / lobbyAverage - 1) * reliability;
}

export function trendIsRate(metric: TrendMetric) {
  return metric !== "mean" && metric !== "score";
}

// Subtract the displayed values, never round the difference of raw readings.
function displayUnits(value: number, metric: TrendMetric) {
  if (metric === "score") return Math.round(value * 10);
  return metric === "mean" ? Math.round(value * 100) : Math.round(value * 1000);
}

export function formatTrendMetric(reading: TrendReading | undefined, metric: TrendMetric) {
  const value = reading?.[metric];
  if (value == null) return "—";
  const units = displayUnits(value, metric);
  if (metric === "mean") return (units / 100).toFixed(2);
  return (units / 10).toFixed(1) + (trendIsRate(metric) ? "%" : "");
}

export function trendChange(point: TrendPoint, metric: TrendMetric) {
  const prior = point.previous?.[metric], value = point[metric];
  if (prior == null || value == null) return;
  return (displayUnits(value, metric) - displayUnits(prior, metric)) / (metric === "mean" ? 100 : 10);
}

export function publishedTrendPoint(track: TrendTrack, at: string) {
  const point = track.points.find(sample => sample.at === at);
  return (point?.board ? point.board.href : track.href) ? point : undefined;
}

export function selectTrendRows(tracks: TrendTrack[], at: string, metric: TrendMetric, order: TrendOrder, filter: string, fee?: number) {
  const cost = filter.startsWith("cost:") ? Number(filter.slice(5)) : fee;
  const style = filter.startsWith("style:") ? filter.slice(6) : undefined;
  const direction = metric === "mean" ? -1 : 1;
  const rows = tracks.flatMap(track => {
    if (filter === "recommended" && !track.recommended) return [];
    const point = publishedTrendPoint(track, at);
    if (!point || point[metric] == null) return [];
    const board = point.board ?? track;
    if ((cost && !board.costs.includes(cost)) || (style && board.playstyle !== style)) return [];
    const change = trendChange(point, metric);
    const improvement = direction * (change ?? 0);
    if ((order === "up" && improvement <= 0) || (order === "down" && improvement >= 0)) return [];
    return [{ track, point, change, improvement, value: point[metric] }];
  });
  return rows.sort((a, b) =>
    (order === "value" ? 0 : order === "up" ? b.improvement - a.improvement : a.improvement - b.improvement) ||
    direction * (b.value - a.value) || b.point.games - a.point.games || a.track.id.localeCompare(b.track.id));
}

// The day picker uses UTC closes. The day-over-day baseline uses the raw
// archive instead, since two adjacent closes can be only a few hours apart.
function baseline(archive: HistoryBatch[], batch: HistoryBatch) {
  const target = Date.parse(batch.capturedAt) - dayMs;
  const scope = batchScope(batch);
  let best: HistoryBatch | undefined;
  let distance = minBatchInterval;
  for (const candidate of archive) {
    const gap = Math.abs(Date.parse(candidate.capturedAt) - target);
    if (gap <= distance && batchScope(candidate) === scope) {
      best = candidate;
      distance = gap;
    }
  }
  return best;
}

function batchScope(batch: HistoryBatch) {
  return [batch.patch, batch.build, batch.model, batch.windowDays, batchRank(batch)].join("|");
}

function reading(sample: RankSample, batch: HistoryBatch): TrendReading {
  return {
    at: batch.capturedAt, games: sample.games, score: trendScore(sample), mean: sample.mean, topFourRate: sample.topFourRate,
    winRate: sample.winRate, pickRate: familyPickRate(sample.games, batch.totalFinishes),
  };
}

export const beijingTrendDay = (at: string) => Math.floor((Date.parse(at) + 8 * 3_600_000) / dayMs);

// Seven Beijing calendar days ending at the selected observation. Filter after
// expanding intraday data so the first day starts at midnight, even across rebindings.
export function trendReadings(track: TrendTrack, point: TrendPoint): TrendSample[] {
  const firstDay = beijingTrendDay(point.at) - 6;
  const end = Date.parse(point.at);
  return track.points.filter(sample => Date.parse(sample.at) <= end && beijingTrendDay(sample.at) >= firstDay)
    .flatMap(sample => [...(sample.intraday ?? []), sample])
    .filter(sample => beijingTrendDay(sample.at) >= firstDay);
}

// A shared time per local date, nearest to the selected close's time of day.
// A missing day leaves earlier readings intact. Equal distances favour the later batch.
export function dailyTrendTimes(times: string[]): string[] {
  if (!times.length) return [];
  const end = times.at(-1)!;
  const origin = Date.parse(end) - beijingTrendDay(end) * dayMs;
  const daily = new Map<number, string>();
  for (const at of times) {
    const day = beijingTrendDay(at);
    const target = origin + day * dayMs;
    const previous = daily.get(day);
    if (!previous || Math.abs(Date.parse(at) - target) <= Math.abs(Date.parse(previous) - target)) daily.set(day, at);
  }
  return [...daily.values()];
}

export function trendGroupChanges(timeline: TrendBatch[], series: TrendSample[][]) {
  const samples = series.map(rows => new Map(rows.map(row => [row.at, row])));
  return timeline.flatMap((after, i) => {
    const before = timeline[i - 1];
    if (!before) return [];
    const modelChanged = before.model != null && after.model != null && String(before.model) !== String(after.model);
    const rebound = samples.some(rows => {
      const a = rows.get(before.at), b = rows.get(after.at);
      return a?.clusterId != null && b?.clusterId != null && String(a.clusterId) !== String(b.clusterId);
    });
    return modelChanged || rebound ? [{ before, after, modelChanged }] : [];
  });
}

function era(edition: string) {
  return /^s\d+-(?:pbe|live)(?=-|$)/i.exec(edition)?.[0]?.toLowerCase();
}

function guideHref(sectionId: string, teamId: string | undefined, boards: ReadonlyMap<string, ReadonlySet<string>>) {
  const teams = boards.get(sectionId);
  if (!teams || (teamId && !teams.has(teamId))) return;
  return canonicalGuidePath(sectionId, teamId);
}

function qualified(point: RankSample) {
  return Number.isSafeInteger(point.games) && point.games >= 100 && Number.isFinite(point.mean) && point.mean >= 1 && point.mean <= 8 &&
    [point.topFourRate, point.winRate].every(rate => Number.isFinite(rate) && rate >= 0 && rate <= 1) &&
    point.winRate <= point.topFourRate;
}

export type CompRise = { previousMean: number; mean: number; topFourGain: number };

// Use the same paired daily observations and display precision as 阵容趋势.
// A later family refresh without a fresh trend observation must clear the badge.
export function recentCompRises(history: CompTrendHistory, model: CompTrendModel | undefined,
  families: GuideFamilyBatch & { model?: number | string }): Record<string, CompRise> {
  const rises: Record<string, CompRise> = {};
  const latest = history.batches.find(batch => batch.capturedAt === model?.days.at(-1));
  if (!model || model.currentPatchPending || !latest || latest.windowDays !== 1 ||
      !latest.familyUpdatedAt || latest.familyUpdatedAt !== families.updatedAt ||
      latest.patch !== families.patch || latest.build !== families.build || latest.model !== families.model ||
      batchRank(latest) !== rankFromUrl(families.statsUrl)) return rises;

  const isolated = new Set(families.isolatedBindings?.map(row => String(row.clusterId)));
  for (const track of model.tracks) {
    const id = track.recommendedKey;
    if (!track.recommended || !id || !track.href || isolated.has(id)) continue;
    const row = families.rows.find(item => String(item.clusterId) === id);
    if (!row || row.trendOnly || row.heroAugment || canonicalGuidePath(row.sectionId, row.teamId) !== track.href) continue;
    const point = track.points.at(-1);
    if (!point?.previous || point.games < 1000 || point.previous.games < 1000) continue;
    const topFourGain = trendChange(point, "topFourRate")!;
    if (trendChange(point, "mean")! <= -0.10 && topFourGain >= 2) {
      rises[id] = { previousMean: point.previous.mean, mean: point.mean, topFourGain };
    }
  }
  return rises;
}

export function buildCompTrendModel(history: CompTrendHistory, season: Season, boards: ReadonlyMap<string, ReadonlySet<string>>,
  active?: { build: string; effectiveAt: string; updateId: string; tierFilter?: string | string[]; trendWindowDays?: number },
  styleFor?: (sectionId: string, teamId?: string) => TrendStyle | undefined,
): CompTrendModel | undefined {
  // An explicit edition and queue keep historical PBE lines out of the live view.
  const currentEra = era(season.id);
  if (!currentEra || history.version !== 1 || era(history.seasonId) !== currentEra ||
      (currentEra.endsWith("-pbe") ? history.queue !== "PBE" || history.scope !== "PBE"
        : history.scope !== "international" || !["1100", "RANKED", "RANKED_TFT"].includes(history.queue))) return;
  const archive = history.batches.filter(batch => Number.isFinite(Date.parse(batch.capturedAt)))
    .sort((a, b) => Date.parse(a.capturedAt) - Date.parse(b.capturedAt));
  const daily = [...new Map(archive.map(batch => [trendDay(batch.capturedAt), batch])).values()];
  const batches: HistoryBatch[] = [];
  // Keep the latest observation of a near-midnight pair as well as each day's last batch.
  for (const batch of daily.reverse()) {
    const newer = batches.at(-1);
    if (!newer || Date.parse(newer.capturedAt) - Date.parse(batch.capturedAt) >= minBatchInterval) batches.push(batch);
  }
  batches.reverse();
  if (!batches.length) return;
  const batchIndex = new Map(archive.map((batch, index) => [batch.id, { batch, index }]));
  const latest = batches[batches.length - 1];
  const latestIsCurrent = !!active && active.build === latest.build && normalizeRank(active.tierFilter) === batchRank(latest) &&
    (active.trendWindowDays === undefined || active.trendWindowDays === latest.windowDays) &&
    Date.parse(latest.capturedAt) >= Date.parse(active.effectiveAt);
  const unitIndex = new Map(season.units.map(unit => [unit.id, unit]));
  const observations = batches.map(batch => ({ batch, prior: baseline(archive, batch) }));
  const scopes = archive.map(batchScope);
  const tracks = history.series.flatMap<TrendTrack>(series => {
    const href = guideHref(series.sectionId, series.teamId, boards);
    if (!boards.has(series.sectionId)) return [];
    const pointIndex = new Map(series.points.map(point => [point.batchId, point]));
    // Include intermediate collections when detecting missing/isolated samples
    // or rebindings, even when both daily endpoints appear to match.
    const segments = new Map<string, string>();
    let segment = 0;
    let previousScope: string | undefined;
    for (const [index, batch] of archive.entries()) {
      const sample = pointIndex.get(batch.id);
      if (!sample || !qualified(sample)) {
        previousScope = undefined;
        continue;
      }
      const scope = scopes[index] + "|" + sample.clusterId;
      if (index === 0 || scope !== previousScope || trendDay(batch.capturedAt) > trendDay(archive[index - 1].capturedAt) + 1) segment++;
      previousScope = scope;
      segments.set(batch.id, String(segment));
    }
    const points: TrendPoint[] = [];
    // Each batch belongs to exactly one selectable close. Keep the intermediate
    // observations for the shared time axis, without repeating entire windows.
    let from = 0;
    for (const { batch, prior } of observations) {
      const until = batchIndex.get(batch.id)!.index;
      const sample = pointIndex.get(batch.id);
      const segment = segments.get(batch.id);
      if (!sample || !segment) continue;
      // A missing close or a model switch during the day must not swallow
      // valid measurements made since the previous published point.
      const intraday = archive.slice(from, until).flatMap(entry => {
        const part = segments.get(entry.id);
        const value = pointIndex.get(entry.id);
        return part && value ? [{ ...reading(value, entry), segment: part, clusterId: value.clusterId }] : [];
      });
      from = until + 1;
      const before = prior && segments.get(prior.id) === segment ? pointIndex.get(prior.id) : undefined;
      points.push({
        ...reading(sample, batch), intraday: intraday.length ? intraday : undefined,
        previous: before && prior ? reading(before, prior) : undefined,
        patch: batch.patch, build: batch.build ?? undefined, rank: batchRank(batch) || undefined,
        sourceUrl: batch.sourceUrl ?? history.sourceUrl, segment, clusterId: sample.clusterId,
      });
    }
    if (!points.length) return [];
    const current = points.at(-1)?.at === latest.capturedAt;
    const currentPoint = current ? pointIndex.get(latest.id) : undefined;
    const carries = series.carryIds.flatMap(id => unitIndex.get(id) ?? []);
    const [carry] = carries;
    const alias = guideAlias(series.sectionId);
    const costs = [...new Set(carries.map(unit => Math.min(5, unit.cost)))].sort((a, b) => a - b);
    return [{
      id: series.id, name: displayGuideName(series.name), alias, href, image: carry?.image, cost: carry?.cost, costs, points,
      secondary: carries[1]?.image, playstyle: styleFor?.(series.sectionId, series.teamId),
      searchNames: [...new Set([...carries.flatMap(unit => unitSearchNames(unit)),
        ...(alias ? [alias] : []), ...guideBoardSearchAliases(series.sectionId, series.teamId ?? "")])],
      recommended: current && latestIsCurrent,
      recommendedKey: currentPoint?.clusterId === undefined ? undefined : String(currentPoint.clusterId),
    }];
  });
  for (const family of history.families ?? []) {
    // Members are explicitly curated variants. Each day retains one real board and its own sample.
    const members = family.members.flatMap(id => tracks.find(track => track.id === id) ?? []);
    if (members.length < 2) continue;
    const daily = new Map<string, { member: TrendTrack; point: TrendPoint }>();
    for (const member of members) {
      for (const point of member.points) {
        if (!daily.has(point.at)) daily.set(point.at, { member, point });
      }
    }
    const readings = [...daily.values()].sort((a, b) => Date.parse(a.point.at) - Date.parse(b.point.at));
    const current = readings.at(-1)!.member;
    let segment = 0;
    const points = readings.map(({ member, point }, index) => {
      const prior = readings[index - 1];
      const switched = prior && prior.member !== member;
      if (switched) segment++;
      const board = { name: member.name, href: member.href, playstyle: member.playstyle, costs: member.costs,
        image: member.image, secondary: member.secondary };
      const prefix = segment + ":" + member.id + ":";
      const intraday = point.intraday?.filter(p => !prior || Date.parse(p.at) > Date.parse(prior.point.at))
        .map(p => ({ ...p, board, segment: prefix + p.segment }));
      return { ...point, segment: prefix + point.segment, board, intraday,
        previous: switched ? undefined : point.previous };
    });
    for (const member of members) tracks.splice(tracks.indexOf(member), 1);
    tracks.push({ ...current, id: family.members[0], name: family.name, points });
  }
  tracks.sort((a, b) => {
    const ap = a.points[a.points.length - 1], bp = b.points[b.points.length - 1];
    return Date.parse(bp.at) - Date.parse(ap.at) || ap.mean - bp.mean || bp.games - ap.games || a.id.localeCompare(b.id);
  });
  const verifiedPatches = new Map<string, TrendPatch>();
  const rankedReferences = new Map<string, { patch: string; marker: TrendPatch }>();
  const observedLabels = new Map<string, HistoryBatch>();
  const referencesByBuild = new Map(patchReferences.filter(reference => era(reference.edition) === currentEra)
    .map(reference => [reference.build.split(".").at(-1), reference.id]));
  const activeReference = active && patchReferences.find(reference => reference.id === active.updateId);
  for (const batch of archive) {
    if (!observedLabels.has(batch.patch)) observedLabels.set(batch.patch, batch);
    const effectiveAt = batch.effectiveAt ?? (active?.build === batch.build ? active?.effectiveAt : undefined);
    if (!effectiveAt || !Number.isFinite(Date.parse(effectiveAt))) continue;
    const referenceId = referencesByBuild.get(batch.build ?? undefined);
    const updateId = referenceId ?? (active?.build === batch.build && !activeReference ? active.updateId : undefined);
    const marker = {
      at: effectiveAt, label: batch.patch + " 实装",
      href: updateId ? versionUpdateLink(updateId) : batch.patchUrl,
    };
    const previous = verifiedPatches.get(batch.patch);
    if (!previous || Date.parse(marker.at) < Date.parse(previous.at)) verifiedPatches.set(batch.patch, marker);
    if (currentEra.endsWith("-live") && referenceId) {
      const previousReference = rankedReferences.get(referenceId);
      if (!previousReference || Date.parse(marker.at) < Date.parse(previousReference.marker.at)) {
        rankedReferences.set(referenceId, { patch: batch.patch, marker });
      }
    }
  }
  // A ranked balance update can have its own verified entry under the same patch label.
  const rankedHotfixes = [...rankedReferences.values()].flatMap(({ patch, marker }) => {
    const first = verifiedPatches.get(patch);
    return first && first.href !== marker.href && Date.parse(first.at) < Date.parse(marker.at) ? [marker] : [];
  });
  const patches = [...verifiedPatches.values(), ...rankedHotfixes, ...[...observedLabels.values()].flatMap(batch =>
    batch === archive[0] || verifiedPatches.has(batch.patch) ? [] : [{
      at: batch.capturedAt, label: batch.patch + " 首批", href: batch.patchUrl,
    }],
  )].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const rankChanges = batches.slice(1).flatMap((batch, index) => {
    const previous = batches[index];
    const labels = [
      batchRank(batch) !== batchRank(previous) && "改取" + rankLabel(batchRank(batch)),
      batch.windowDays !== previous.windowDays && `近 ${batch.windowDays} 天`,
    ].filter(Boolean);
    return labels.length ? [{ at: batch.capturedAt, label: labels.join(" · ") }] : [];
  });
  const hasRankedScopes = archive.some(batch => batchRank(batch));
  const seenEvents = new Set<string>();
  const discoveries = [...history.discoveries].sort((left, right) =>
    (batchIndex.get(right.batchId)?.index ?? -1) - (batchIndex.get(left.batchId)?.index ?? -1) ||
    Number(right.kind === "new") - Number(left.kind === "new"),
  ).flatMap<TrendDiscovery>(event => {
    const entry = batchIndex.get(event.batchId);
    if (!entry || !["new", "change"].includes(event.kind)) return [];
    const sampleScope = hasRankedScopes ? `${rankLabel(batchRank(entry.batch))} · 近 ${entry.batch.windowDays} 天` : undefined;
    const key = [entry.batch.model, event.clusterId ?? event.id, event.kind, event.reason, sampleScope].join("|");
    if (seenEvents.has(key)) return [];
    seenEvents.add(key);
    const local = event.sectionId && guideHref(event.sectionId, event.teamId, boards);
    const ids = representativeRoster(event.representativeIds, event.carryIds, id => unitIndex.has(id));
    const units = ids?.map(id => {
      const { name, image } = unitIndex.get(id)!;
      return { name, image };
    });
    return [{
      id: event.id, name: displayGuideName(event.name), at: entry.batch.capturedAt,
      kind: event.kind === "change" ? "打法变化" : ids ? "新阵容" : "分组记录",
      units, level: ids && usedPopulation(ids.map(unitId => ({ unitId }))),
      patch: entry.batch.patch, sampleScope,
      reason: displayTraitNames(event.reason ?? "")
        .replace("尚未关联攻略，核对是否补变阵", "分组未关联攻略")
        .replace("历史攻略关联待复核", "旧攻略关联")
        .replaceAll("代表棋盘有变", "代表棋盘变化")
        .replaceAll("代表配装分工有变", "配装变化")
        .replaceAll("搜牌节奏有变", "搜牌节奏变化"),
      status: event.status === "待交叉核对" ? "待复核" : event.status,
      games: event.games, mean: event.mean,
      href: local || event.href,
    }];
  });
  const describe = (batch: HistoryBatch): TrendBatch => ({
    at: batch.capturedAt, patch: batch.patch, rank: batchRank(batch), windowDays: batch.windowDays, model: batch.model,
  });
  const scope = [history.source, currentEra.replace("-", " ").toUpperCase()].join(" · ");
  return {
    scope, windowDays: latest.windowDays, sampleRank: batchRank(latest) || undefined,
    days: batches.map(batch => batch.capturedAt), tracks, patches, rankChanges, discoveries,
    timeline: archive.map(describe),
    snapshots: observations.map(({ batch, prior }) => ({ ...describe(batch), previousAt: prior?.capturedAt })),
    currentPatchPending: Boolean(active && (!latestIsCurrent || !tracks.some(track => track.recommended))),
    note: "日期菜单取每天 UTC 最后一批，间隔不足 3 小时取较新批。较昨日取距 24 小时前最近的一批，最多相差 3 小时。换盘、换统计口径或中间缺样时不比较。",
  };
}
