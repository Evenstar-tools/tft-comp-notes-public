import { patchReferences } from "../data/patch-notes.ts";
import { familyPickRate } from "./guide-family-stats.ts";
import { canonicalGuidePath } from "./guide-slugs.ts";
import type { Season } from "./types";
import { displayGuideName, displayTraitNames } from "./trait-names.mjs";
import { versionUpdateLink } from "./version-updates.ts";
import { normalizeRank, rankFromUrl, rankLabel } from "./rank-scope.mjs";

export type TrendPoint = {
  at: string; games: number; mean: number; topFourRate: number; winRate: number;
  strength: number; winShare: number | null; top4Share: number | null;
  pickRate: number | null; totalFinishes?: number | null;
  patch: string; build?: string; rank?: string; sourceUrl?: string; segment?: string; board?: { name: string; href?: string };
};
export type TrendMetric = keyof Pick<TrendPoint, "strength" | "mean" | "winShare" | "top4Share" | "pickRate">;
export type TrendTrack = {
  id: string; name: string; href?: string; image?: string; cost?: number; costs: number[];
  recommended: boolean; recommendedKey?: string; delta?: number; points: TrendPoint[];
};
export type TrendPatch = { at: string; label: string; href?: string };
export type TrendDiscovery = {
  id: string; name: string; at: string; kind: "新阵容" | "打法变化";
  patch: string; sampleScope?: string; reason: string; status?: string; href?: string; games?: number; mean?: number;
};
export type CompTrendModel = {
  scope: string; note?: string; currentPatchPending?: boolean;
  windowDays?: number; sampleRank?: string;
  days: string[]; tracks: TrendTrack[]; patches: TrendPatch[]; discoveries: TrendDiscovery[];
  rankChanges?: TrendPatch[];
};

type RankSample = Pick<TrendPoint, "games" | "mean" | "topFourRate" | "winRate">;
type HistoryBatch = {
  id: string; capturedAt: string; patch: string; build: string | null; model?: number | string;
  windowDays: number; windowStart: string | null; windowEnd: string | null; effectiveAt?: string;
  totalFinishes?: number | null;
  patchUrl?: string; sourceUrl?: string; statsUrl?: string; rank?: string;
};
type HistoryTrack = {
  id: string; sectionId: string; teamId?: string; name: string; carryIds: string[];
  points: (RankSample & { batchId: string; clusterId?: string | number })[];
};
type HistoryDiscovery = {
  id: string; batchId: string; name: string; kind: string; reason: string;
  clusterId?: string | number; status?: string;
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

export function trendSegmentConnections(track: TrendTrack, visibleDays: ReadonlySet<string>) {
  const points = track.points.filter(point => visibleDays.has(point.at));
  const board = (point: TrendPoint) => point.board?.href ?? point.board?.name;
  return points.slice(1).flatMap((point, index) => {
    const prior = points[index];
    return prior.segment !== point.segment && board(prior) === board(point) ? [{
      key: track.id + ":" + point.at, trackId: track.id,
      segment: [
        { x: trendDay(prior.at) * dayMs, y: prior.strength },
        { x: trendDay(point.at) * dayMs, y: point.strength },
      ] as const,
    }] : [];
  });
}

export function trendPatchLabel(label: string) {
  const version = label.split(" ")[0];
  return /^\d+\.\d+[a-z]+$/i.test(version) ? `${version} 热补` : version;
}

function recentComparablePoints(track: TrendTrack, metric: TrendMetric) {
  const last = track.points.at(-1);
  return track.points.slice(-4).filter(point => point[metric] !== null && point.segment === last?.segment &&
    (metric !== "mean" || (point.board?.name === last?.board?.name && point.board?.href === last?.board?.href)));
}

export function hasTrendComparison(track: TrendTrack, latest: string | undefined) {
  return track.points.at(-1)?.at === latest && recentComparablePoints(track, "strength").length > 1;
}

export function selectTrendWindow(tracks: TrendTrack[], filter: string, days: string[], metric: TrendMetric) {
  const latest = days.at(-1);
  const costFilter = filter.startsWith("cost:") ? Number(filter.slice(5)) : undefined;
  const higherIsBetter = metric !== "mean";
  const threshold = metric === "strength" ? 0.025 : 0.005;
  const latestValue = (track: TrendTrack) => track.points.at(-1)?.[metric] ?? null;
  const change = (track: TrendTrack) => {
    const last = track.points.at(-1)!;
    const recent = recentComparablePoints(track, metric);
    if (recent.length < 2) return 0;
    const raw = (last[metric] as number) - (recent[0][metric] as number);
    return higherIsBetter ? raw : -raw;
  };
  const candidates = tracks.filter(track => {
    const point = track.points.at(-1);
    if (!point || point.at !== latest || point[metric] === null) return false;
    if (filter === "up") return change(track) > threshold;
    if (filter === "down") return change(track) < -threshold;
    if (filter === "recommended") return track.recommended;
    if (costFilter !== undefined) return track.costs.includes(costFilter);
    return true;
  });
  if (filter === "up") candidates.sort((a, b) => change(b) - change(a));
  else if (filter === "down") candidates.sort((a, b) => change(a) - change(b));
  else if ((filter === "top" || costFilter !== undefined) && higherIsBetter) {
    candidates.sort((a, b) => (latestValue(b) ?? -Infinity) - (latestValue(a) ?? -Infinity));
  }
  const limit = filter === "recommended" ? 6 : 10;
  if (costFilter !== undefined) return { tracks: candidates, days };
  if (filter === "top" && metric === "strength") return { tracks: candidates.slice(0, limit), days };
  const dates = new Set(days);
  const multiDay: TrendTrack[] = [], singleDay: TrendTrack[] = [];
  for (const track of candidates) {
    const hasEarlier = track.points.some(point => point.at !== latest && dates.has(point.at) && point[metric] !== null);
    (hasEarlier ? multiDay : singleDay).push(track);
  }
  return { tracks: [...multiDay, ...singleDay].slice(0, limit), days };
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

function impactTotals(batchId: string, series: ReadonlyMap<string, HistoryTrack["points"][number]>[]) {
  const totals = { wins: 0, top4s: 0 };
  const seen = new Set<string>();
  for (const samples of series) {
    const sample = samples.get(batchId);
    if (!sample || !qualified(sample)) continue;
    // One source sample can be linked to multiple guide boards.
    if (sample.clusterId !== undefined) {
      const key = [sample.clusterId, sample.games, sample.winRate, sample.topFourRate, sample.mean].join("|");
      if (seen.has(key)) continue;
      seen.add(key);
    }
    const wins = sample.games * sample.winRate;
    const top4s = sample.games * sample.topFourRate;
    totals.wins += wins;
    totals.top4s += top4s;
  }
  return totals;
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

function impactMetrics(sample: RankSample, totals: ReturnType<typeof impactTotals>) {
  const wins = sample.games * sample.winRate;
  const top4s = sample.games * sample.topFourRate;
  const winShare = totals.wins > 0 ? wins / totals.wins : null;
  const top4Share = totals.top4s > 0 ? top4s / totals.top4s : null;
  const avpNorm = clamp01((4.90 - sample.mean) / 1.40);
  const winNorm = clamp01((sample.winRate - 0.06) / 0.18);
  const top4Norm = clamp01((sample.topFourRate - 0.42) / 0.26);
  const quality = 0.55 * avpNorm + 0.25 * winNorm + 0.20 * top4Norm;
  const volNorm = clamp01(Math.log10(Math.max(100, sample.games) / 100) / 3);
  const strength = clamp01(0.82 * quality + 0.18 * volNorm * avpNorm);
  return { strength, winShare, top4Share };
}

export function buildCompTrendModel(history: CompTrendHistory, season: Season, boards: ReadonlyMap<string, ReadonlySet<string>>,
  active?: { build: string; effectiveAt: string; updateId: string; tierFilter?: string | string[]; trendWindowDays?: number },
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
  const seriesSamples = history.series.map(series => new Map(series.points.map(point => [point.batchId, point])));
  const observations = batches.map(batch => ({ batch, totals: impactTotals(batch.id, seriesSamples) }));
  const tracks = history.series.flatMap<TrendTrack>((series, seriesIndex) => {
    const href = guideHref(series.sectionId, series.teamId, boards);
    if (!boards.has(series.sectionId)) return [];
    const pointIndex = seriesSamples[seriesIndex];
    const points: TrendPoint[] = [];
    let previousIndex = -2;
    let previousDay = -2;
    let previousScope = "";
    let segment = 0;
    for (const [index, { batch, totals }] of observations.entries()) {
      const sample = pointIndex.get(batch.id);
      if (!sample || !qualified(sample)) continue;
      const day = trendDay(batch.capturedAt);
      const rank = batchRank(batch);
      const scope = [batch.patch, batch.build, batch.model, batch.windowDays, rank, sample.clusterId].join("|");
      const adjacent = index === previousIndex + 1 && day === previousDay + 1;
      if (!adjacent || scope !== previousScope) segment += 1;
      previousIndex = index;
      previousDay = day;
      previousScope = scope;
      points.push({
        at: batch.capturedAt, games: sample.games, mean: sample.mean, topFourRate: sample.topFourRate, winRate: sample.winRate,
        ...impactMetrics(sample, totals),
        pickRate: familyPickRate(sample.games, batch.totalFinishes), totalFinishes: batch.totalFinishes,
        patch: batch.patch, build: batch.build ?? undefined, rank: rank || undefined,
        sourceUrl: batch.sourceUrl ?? history.sourceUrl, segment: String(segment),
      });
    }
    const now = points[points.length - 1];
    if (!now) return [];
    const before = points[points.length - 2];
    const current = previousIndex === batches.length - 1;
    const delta = current && before && now.segment === before.segment ? now.mean - before.mean : undefined;
    const currentPoint = current ? pointIndex.get(latest.id) : undefined;
    const carries = series.carryIds.flatMap(id => unitIndex.get(id) ?? []);
    const [carry] = carries;
    const costs = [...new Set(carries.map(unit => Math.min(5, unit.cost)))].sort((a, b) => a - b);
    return [{
      id: series.id, name: displayGuideName(series.name), href, image: carry?.image, cost: carry?.cost, costs, points, delta,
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
    const previous = readings.at(-2);
    const points = readings.map(({ member, point }) => ({ ...point, segment: member.id + ":" + point.segment,
      board: { name: member.name, href: member.href } }));
    for (const member of members) tracks.splice(tracks.indexOf(member), 1);
    tracks.push({ ...current, id: family.members[0], name: family.name, points,
      delta: previous?.member === current && previous.point === current.points.at(-2) ? current.delta : undefined });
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
    return [{
      id: event.id, name: displayGuideName(event.name), at: entry.batch.capturedAt,
      kind: event.kind === "change" ? "打法变化" : "新阵容",
      patch: entry.batch.patch, sampleScope,
      reason: displayTraitNames(event.reason ?? "")
        .replace("尚未关联攻略，核对是否补变阵", "未收录")
        .replace("历史攻略关联待复核", "旧攻略关联")
        .replaceAll("代表棋盘有变", "代表棋盘变化")
        .replaceAll("代表配装分工有变", "配装变化")
        .replaceAll("搜牌节奏有变", "搜牌节奏变化"),
      status: event.status === "待交叉核对" ? "待复核" : event.status,
      games: event.games, mean: event.mean,
      href: local || event.href || entry.batch.sourceUrl || history.sourceUrl,
    }];
  });
  const scope = [history.source, currentEra.replace("-", " ").toUpperCase()].join(" · ");
  return {
    scope, windowDays: latest.windowDays, sampleRank: batchRank(latest) || undefined,
    days: batches.map(batch => batch.capturedAt), tracks, patches, rankChanges, discoveries,
    currentPatchPending: Boolean(active && (!latestIsCurrent || !tracks.some(track => track.recommended))),
    note: "每天取 UTC 最后一批，间隔不足 3 小时保留较新批。缺样日、换盘或换统计口径时断线。Top 10 按最新观测日的综合表现排序。",
  };
}
