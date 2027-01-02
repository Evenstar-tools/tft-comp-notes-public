import { GUIDE_SECTION_IDS } from "./guide-identities.ts";
import type { Team } from "./types";
import { hasPriorityTopFour, priorityMinGames } from "./recommendation-priority.ts";
import { boardQuerySignature } from "./owner-board-query.ts";
import { editionScope } from "./version-updates.ts";
import { normalizeRank, rankFromUrl } from "./rank-scope.mjs";

export interface GuideFamilyStat {
  sectionId: string;
  teamId?: string;
  landingTeamId?: string;
  sharedTeamIds?: string[];
  boardSignatures?: Partial<Record<string, string>>;
  clusterId: string | number;
  name: string;
  sourceName: string;
  aliases?: string[];
  carryIds: string[];
  heroAugment?: boolean;
  trendOnly?: boolean;
  games: number;
  mean: number;
  winRate: number;
  topFourRate: number;
  url: string;
}

export type GuideFamilySmallSample = Omit<GuideFamilyStat, "mean" | "winRate" | "topFourRate"> & {
  mean: number | null;
  winRate: number | null;
  topFourRate: number | null;
};

export type GuideFamilyConditionStats = {
  sectionId: string;
  teamId: string;
  clusterId: string;
  observedAt: string;
  sourceUrl: string;
  baseline: { games: number; mean: number };
  items: { unitId: string; itemId: string; games: number; mean: number }[];
};

export interface GuideFamilyBatch {
  seasonId: string;
  queue: string;
  patch: string;
  days: number;
  updatedAt?: string | null;
  statsUrl?: string;
  totalFinishes?: number;
  build?: string;
  spansBuilds?: boolean;
  rows: GuideFamilyStat[];
  smallSamples?: GuideFamilySmallSample[];
  isolatedBindings?: { clusterId: string | number }[];
  conditionStats?: GuideFamilyConditionStats[];
}

export const guideFamilyMinGames = 100;
export const placementCutoff = 4.5;
export const highWinRateCutoff = 0.15;
export type RecommendationTier = "recommended" | "secondary" | "review";
export const guideTierLabels = { recommended: "推荐", secondary: "次选", review: "待复核" } as const;

export function recommendationTier(
  stat?: Pick<GuideFamilySmallSample, "games" | "mean"> & { winRate?: number | null },
): RecommendationTier {
  if (!stat || !Number.isSafeInteger(stat.games) || stat.games < guideFamilyMinGames ||
      stat.mean === null || !Number.isFinite(stat.mean) || stat.mean < 1 || stat.mean > 8) return "review";
  const highWinRate = stat.winRate !== undefined && stat.winRate !== null && Number.isFinite(stat.winRate) &&
    stat.winRate >= highWinRateCutoff && stat.winRate <= 1;
  return stat.mean <= placementCutoff || highWinRate ? "recommended" : "secondary";
}

export function guideDirectoryTier(stat: Parameters<typeof recommendationTier>[0], status?: string): RecommendationTier {
  return status === "review" ? "review" : recommendationTier(stat);
}

export function formatRecommendationMean(mean: number): string {
  const usual = mean.toFixed(2);
  if (mean <= placementCutoff || Number(usual) !== placementCutoff) return usual;
  // A secondary route must not look like an exact 4.50 after rounding.
  for (let digits = 3; digits < 16; digits++) {
    const precise = mean.toFixed(digits);
    if (Number(precise) > placementCutoff) return precise;
  }
  return String(mean);
}

export type GuideFamilySnapshot = GuideFamilyBatch & { sourceUrl: string };
type FamilyBatchMetadata = Pick<GuideFamilyBatch, "seasonId" | "queue" | "patch" | "days" | "statsUrl" | "updatedAt" | "build" | "spansBuilds">;
type FamilyPatch = { seasonId?: string; build?: string; label: string; effectiveAt: string; tierFilter?: string | string[]; patchWindowDays?: number };
const day = 24 * 60 * 60 * 1000;
const recommendationGrace = day / 2;

function matchesEditionQueue(scope: string, queue: string | undefined) {
  const normalized = queue?.toUpperCase();
  return scope.endsWith("-pbe") ? normalized === "PBE" : ["RANKED", "RANKED_TFT", "1100"].includes(normalized ?? "");
}

function matchesFamilyScope(batch: FamilyBatchMetadata, seasonId: string, patch: FamilyPatch) {
  const scope = editionScope(seasonId);
  if (!scope || (patch.seasonId && editionScope(patch.seasonId) !== scope) ||
      batch.seasonId !== seasonId || !Number.isInteger(batch.days) || batch.days < 1) return false;
  return matchesEditionQueue(scope, batch.queue) && normalizeRank(patch.tierFilter) === rankFromUrl(batch.statsUrl) &&
    (patch.patchWindowDays === undefined || patch.patchWindowDays === batch.days);
}

export function currentFamilyBatch(
  batch: FamilyBatchMetadata, seasonId: string, patch?: FamilyPatch,
): boolean {
  if (!patch || !matchesFamilyScope(batch, seasonId, patch) ||
      !(Date.parse(batch.updatedAt ?? "") >= Date.parse(patch.effectiveAt))) return false;
  // MetaTFT can name the same build differently from the site's Riot patch label.
  const version = /\b(\d+\.\d+)([a-z]?)\b/i;
  const source = batch.patch?.match(version), current = patch.label.match(version);
  if (patch.patchWindowDays !== undefined && (source?.[0] !== current?.[0] || !batch.build || batch.build !== patch.build)) return false;
  return Boolean(source && current && source[1] === current[1] &&
    (batch.build && patch.build ? batch.build === patch.build :
      !source[2] || !current[2] || source[2].toLowerCase() === current[2].toLowerCase()));
}

export function currentFamilyConditionStats(batch: GuideFamilyBatch, seasonId: string, patch: FamilyPatch | undefined,
  sectionId: string, clusterId?: string | number) {
  if (!patch?.build || batch.build !== patch.build || !currentFamilyBatch(batch, seasonId, patch)) return;
  return batch.conditionStats?.find(sample => sample.sectionId === sectionId &&
    (clusterId === undefined || sample.clusterId === String(clusterId)) &&
    Date.parse(sample.observedAt) >= Date.parse(patch.effectiveAt) &&
    batch.rows.some(row => !row.trendOnly && row.sectionId === sectionId && row.teamId === sample.teamId && String(row.clusterId) === sample.clusterId));
}

export function currentRecommendationEvidence(
  batch: FamilyBatchMetadata, seasonId: string, patch?: FamilyPatch, reviewedRollingPatch?: string,
) {
  if (!patch || !currentFamilyBatch(batch, seasonId, patch)) return false;
  // A reviewed rolling cohort can keep the same source patch across a Riot hotfix.
  if (batch.spansBuilds) return !!patch.build && batch.build === patch.build && batch.patch === reviewedRollingPatch;
  return batch.build ? batch.build === patch.build :
    Date.parse(batch.updatedAt ?? "") - batch.days * day >= Date.parse(patch.effectiveAt);
}

export function previousRecommendationDeadline(
  batch: FamilyBatchMetadata, seasonId: string, patch: FamilyPatch | undefined, now: number,
) {
  if (!patch || patch.patchWindowDays !== undefined || !matchesFamilyScope(batch, seasonId, patch) || !batch.patch ||
      (patch.build && batch.build === patch.build)) return;
  const effectiveAt = Date.parse(patch.effectiveAt);
  const expiresAt = effectiveAt + recommendationGrace;
  if (Date.parse(batch.updatedAt ?? "") < effectiveAt && now >= effectiveAt && now < expiresAt) return expiresAt;
}

export type GuideFamilyMetric = "pickRate" | "mean" | "topFourRate" | "winRate";
export type GuideFamilyDirection = "asc" | "desc";

export function familyPickRate(games: number, totalFinishes?: number | null): number | null {
  if (totalFinishes == null || !Number.isSafeInteger(totalFinishes) || totalFinishes <= 0 ||
      !Number.isSafeInteger(games) || games < 0 || games > totalFinishes) return null;
  return games / totalFinishes;
}

export function familyMetricValue(row: GuideFamilyStat, metric: GuideFamilyMetric, totalFinishes?: number): number | null {
  if (metric === "pickRate") return familyPickRate(row.games, totalFinishes);

  const value = row[metric];
  const [minimum, maximum] = metric === "mean" ? [1, 8] : [0, 1];
  return Number.isFinite(value) && value >= minimum && value <= maximum ? value : null;
}

export function compareGuideFamilyPerformance(
  a: GuideFamilyStat, b: GuideFamilyStat, metric: GuideFamilyMetric,
  direction: GuideFamilyDirection, totalFinishes?: number,
): number {
  const left = familyMetricValue(a, metric, totalFinishes);
  const right = familyMetricValue(b, metric, totalFinishes);
  if (left === null && right !== null) return 1;
  if (right === null && left !== null) return -1;
  if (left !== null && right !== null && left !== right) return direction === "asc" ? left - right : right - left;
  return b.games - a.games || String(a.clusterId).localeCompare(String(b.clusterId));
}

export const recommendationGroups = [
  { id: "featured", label: "推荐" },
  { id: "reroll", label: "赌狗（1–3 费）" },
  { id: "fast8", label: "84" },
  { id: "fast9", label: "95" },
  { id: "heroAugment", label: "英雄强化" },
] as const;

export type RecommendationGroup = typeof recommendationGroups[number]["id"];

// Reader-only presentation after ranking and filtering. Never rewrite owner slots or pool stats.
type ReaderCard = { group: RecommendationGroup; rating: { sectionId: string }; dataOrder?: number };
export function readerRecommendationLayout<T extends ReaderCard>(visible: T[]) {
  const { showoffDraven, choreographerDravenViego, prodigyMalzahar } = GUIDE_SECTION_IDS;
  const primary = visible.find(c => c.rating.sectionId === showoffDraven);
  const alternate = primary && visible.find(c => c.rating.sectionId === choreographerDravenViego);
  const groups = [
    { id: "featured", label: "推荐" }, { id: "reroll", label: "优先考虑" },
    { id: "fast8", label: "八级发力" }, { id: "fast9", label: "能上九再选" },
    { id: "opening", label: "特定开局" }, { id: "heroAugment", label: "英雄强化" },
  ] as const;
  function destination(card: T) {
    switch (card.rating.sectionId) {
      case prodigyMalzahar:
      case "ocean-ashe-lulu": return "opening";
      case "sample-block-0307":
      case "sample-block-0854": return "fast9";
      default: return card.group;
    }
  }
  return {
    primary, alternate,
    groups: groups.map(group => ({
      ...group,
      // Moving between groups must not carry the old group order into the new one.
      entries: visible.filter(card => card !== alternate && destination(card) === group.id)
        .sort((a, b) => (a.dataOrder ?? homeDefaultVisible) - (b.dataOrder ?? homeDefaultVisible)),
    })).filter(group => group.entries.length),
  };
}

export const recommendationTiers = ["OP", "S+", "S", "S-", "A+", "A", "A-", "B", "C"] as const;
export type RecommendationStrengthTier = typeof recommendationTiers[number];
export const recommendationTierGroups = ["OP", "S", "A", "B", "C"] as const;
export type RecommendationTierGroup = typeof recommendationTierGroups[number];

export function recommendationTierGroup(tier?: RecommendationStrengthTier): RecommendationTierGroup | undefined {
  if (!tier) return undefined;
  if (tier === "OP") return "OP";
  if (tier.startsWith("S")) return "S";
  if (tier.startsWith("A")) return "A";
  return tier === "C" ? "C" : "B";
}

export function availableRecommendationTierGroups(tiers: Iterable<RecommendationStrengthTier | undefined>): RecommendationTierGroup[] {
  const present = new Set<RecommendationTierGroup>();
  for (const tier of tiers) {
    const group = recommendationTierGroup(tier);
    if (group) present.add(group);
  }
  return recommendationTierGroups.filter(group => present.has(group));
}

// A rating chosen alongside style/cost remains a constraint even if the intersection is empty.
// A retired rating in an old, unfiltered link still falls back to all current recommendations.
export function filterRecommendationTier<T extends { tier?: RecommendationStrengthTier }>(
  cards: T[], requested?: RecommendationTierGroup, keepEmpty = false,
) {
  const tiers = cards.map(card => card.tier);
  if (keepEmpty && requested) tiers.push(requested);
  const buckets = availableRecommendationTierGroups(tiers);
  const value = requested && buckets.includes(requested) ? requested : undefined;
  return { buckets, value, visible: value ? cards.filter(card => recommendationTierGroup(card.tier) === value) : cards };
}

export type RecommendationStat = Pick<GuideFamilyStat, "sectionId" | "name" | "games" | "mean" | "url"> & {
  teamId: string;
  carryId?: string;
  topFourRate?: number;
  winRate?: number;
  sampleScope?: string;
  sampleNote?: string;
  date?: string;
};

export type HomeRecommendationRating = RecommendationStat |
  (Pick<RecommendationStat, "teamId" | "sectionId" | "name" | "carryId"> & { mean?: undefined; games?: undefined });

export type OwnerRecommendationOverride = "pin" | "include" | "exclude";

export const homeRecommendationMinGames = priorityMinGames;
export const homeRecommendationCutoff = 4.40;
export const homeDefaultVisible = 12;
const homeMaxPerGroup = 8;
const homeMaxHeroAugment = 2;
const homeMaxFeatured = 9;

export function recommendationGroupAllowsGuide(group: RecommendationGroup, heroAugment: boolean) {
  return group === "featured" || (group === "heroAugment") === heroAugment;
}

export function homeRecommendationGroupLimit(group: RecommendationGroup) {
  return group === "featured" ? homeMaxFeatured : group === "heroAugment" ? homeMaxHeroAugment : homeMaxPerGroup;
}

type HomeRecommendationSample = Pick<GuideFamilyStat, "games" | "mean">;

export function hasHomeRecommendationSample(rating: HomeRecommendationRating): rating is RecommendationStat;
export function hasHomeRecommendationSample(rating: Partial<HomeRecommendationSample>): rating is HomeRecommendationSample;
export function hasHomeRecommendationSample({ games, mean }: Partial<HomeRecommendationSample>) {
  return games !== undefined && mean !== undefined && recommendationTier({ games, mean }) !== "review";
}

export function homeRecommendationEligible(rating: HomeRecommendationRating): rating is RecommendationStat;
export function homeRecommendationEligible(rating: Partial<HomeRecommendationSample>): boolean;
export function homeRecommendationEligible(rating: Partial<HomeRecommendationSample>) {
  return hasHomeRecommendationSample(rating) && rating.games >= homeRecommendationMinGames && rating.mean <= homeRecommendationCutoff;
}

export type RecommendationStats = {
  seasonId: string;
  queue: string;
  patch: string;
  build: string;
  hours: number;
  rank?: string;
  updatedAt?: string | null;
  rows: (RecommendationStat & Pick<GuideFamilyStat, "topFourRate" | "winRate">)[];
};

export function canRankRecommendations(stats: RecommendationStats, seasonId: string, patch: {
  build: string;
  effectiveAt: string;
  tierFilter?: string | string[];
  patchWindowDays?: number;
  metaTftPatch?: { patch: string; bPatch?: string };
}) {
  const scope = editionScope(seasonId);
  const expected = patch.metaTftPatch;
  const end = Date.parse(stats.updatedAt ?? "");
  const start = end - stats.hours * 3600000;
  return patch.patchWindowDays === undefined && stats.seasonId === seasonId && stats.build === patch.build &&
    normalizeRank(patch.tierFilter) === normalizeRank(stats.rank) &&
    (!scope || matchesEditionQueue(scope, stats.queue)) &&
    (!expected || stats.patch === expected.patch + (expected.bPatch ?? "")) &&
    stats.hours > 0 && start >= Date.parse(patch.effectiveAt);
}

export function recommendationGroup(style: string, carryCosts: number[], rollLevel?: number): RecommendationGroup | undefined {
  if (/速[八8]|^(84|8级成型|8级稳血)$/.test(style)) return "fast8";
  if (/速[九9]|^(95|9级成型)$/.test(style)) return "fast9";
  if (carryCosts.some(cost => cost >= 1 && cost <= 3) &&
      (/慢[搜D]|赌/i.test(style) || (!style && rollLevel !== undefined && rollLevel >= 5 && rollLevel <= 7))) return "reroll";
}

type HomeRecommendationCandidate = {
  guideFamily?: string;
  group: RecommendationGroup;
  defaultGroup?: RecommendationGroup;
  familyId: string;
  relatedFamilyIds?: string[];
  rating: HomeRecommendationRating;
  override?: OwnerRecommendationOverride;
  pinOrder?: number;
  position?: number;
  launchOrder?: number;
};

function compareHomeRoutes(a: HomeRecommendationCandidate, b: HomeRecommendationCandidate) {
  const aPinned = a.override === "pin", bPinned = b.override === "pin";
  if (aPinned !== bPinned) return aPinned ? -1 : 1;
  const pinDifference = aPinned ? (a.pinOrder ?? 0) - (b.pinOrder ?? 0) : 0;
  return pinDifference || compareHomePerformance(a, b);
}

function compareHomePerformance(a: HomeRecommendationCandidate, b: HomeRecommendationCandidate) {
  const aSample = hasHomeRecommendationSample(a.rating) ? a.rating : undefined;
  const bSample = hasHomeRecommendationSample(b.rating) ? b.rating : undefined;
  if (aSample && !bSample) return -1;
  if (bSample && !aSample) return 1;
  const sampleDifference = aSample && bSample ? aSample.mean - bSample.mean || bSample.games - aSample.games : 0;
  return sampleDifference || ((a.launchOrder ?? homeDefaultVisible) - (b.launchOrder ?? homeDefaultVisible)) ||
    (a.familyId < b.familyId ? -1 : Number(a.familyId > b.familyId));
}

function homeSelectionPriority(route: HomeRecommendationCandidate) {
  if (route.position !== undefined) return 0;
  if (route.override === "pin") return 1;
  return route.launchOrder !== undefined || (route.override === "include" && !hasHomeRecommendationSample(route.rating)) ? 2 : 3;
}

export function recommendationRouteClaims() {
  const boards = new Set<string>();
  const families = new Set<string>();
  return {
    has: (boardIds: readonly string[], familyIds: readonly string[]) =>
      boardIds.some(id => boards.has(id)) || familyIds.some(id => families.has(id)),
    add(boardIds: readonly string[], familyIds: readonly string[]) {
      for (const id of boardIds) boards.add(id);
      for (const id of familyIds) families.add(id);
    },
  };
}

export const recommendationModes = [
  { id: "auto", label: "综合推荐" },
  { id: "top4", label: "稳前四" },
  { id: "win", label: "冲第一" },
] as const;
export type RecommendationMode = typeof recommendationModes[number]["id"];
export type DataRecommendationMode = RecommendationMode;

export const recommendationPriorGames = 500;
export const recommendationConfidenceGames = 1000;
export const recommendationWeights = { mean: 0.50, top4: 0.35, win: 0.15 } as const;
export const dataTierCutoffs = { S: 0.30, "A+": 0.20, A: 0.10 } as const;

// Compare improvements over an even eight-player lobby. Shrink only the
// ranking signal, never the observed figures displayed on a card.
export function recommendationScore(rating: HomeRecommendationRating) {
  if (!homeRecommendationEligible(rating)) return;
  const { mean, games, topFourRate, winRate } = rating;
  if (topFourRate == null || winRate == null || !Number.isFinite(topFourRate) || !Number.isFinite(winRate)
      || winRate < 0 || winRate > topFourRate || topFourRate > 1) return;
  const weight = games / (games + recommendationPriorGames);
  // Fade out the extra discount smoothly. Shrinking a negative gap would reward a small sample.
  const confidence = Math.sqrt(Math.min(1, games / recommendationConfidenceGames));
  const adjust = (gap: number) => gap * weight * (gap > 0 ? confidence : 1);
  const top4Gap = topFourRate - 0.5;
  const winGap = winRate - 0.125;
  // 0.4 places, 10 pp of top-four or 5 pp of wins give the same normalized advantage.
  const auto = adjust(recommendationWeights.mean * (4.5 - mean) +
    recommendationWeights.top4 * 4 * top4Gap + recommendationWeights.win * 8 * winGap);
  const top4 = adjust(top4Gap);
  const win = adjust(winGap);
  const tier: RecommendationStrengthTier = auto >= dataTierCutoffs.S ? "S" :
    auto >= dataTierCutoffs["A+"] ? "A+" : auto >= dataTierCutoffs.A ? "A" : "B";
  return { auto, top4, win, tier };
}

type DataCandidate = HomeRecommendationCandidate & {
  systemCore?: boolean | "approved";
  decision?: { status: string };
};

export function selectDataRecommendations<T extends DataCandidate>(routes: T[], mode: DataRecommendationMode) {
  const ranked = routes.flatMap(route => {
    if (route.override === "exclude" || route.decision?.status === "avoid" || route.decision?.status === "review"
        || route.systemCore === true) return [];
    const score = recommendationScore(route.rating);
    const group = route.defaultGroup ?? route.group;
    if (!score || group === "featured") return [];
    // Match placement's coefficient only in the automatic sort. The rating
    // and both specialist lists still use their original, independent scores.
    const bonus = mode === "auto" && route.rating.games !== undefined &&
      hasPriorityTopFour(route.rating.games, route.rating.topFourRate)
      ? (recommendationWeights.mean - recommendationWeights.top4) * 4 * score.top4 : 0;
    return [{ route, group, score, order: score[mode] + bonus }];
  }).sort((a, b) => b.order - a.order || b.score.auto - a.score.auto ||
    compareHomePerformance(a.route, b.route) || a.route.rating.teamId.localeCompare(b.route.rating.teamId));

  const claims = recommendationRouteClaims();
  const guides = new Set<string>();
  const counts = new Map<RecommendationGroup, number>();
  const selected: (T & { dataTier: RecommendationStrengthTier })[] = [];
  for (const { route, group, score } of ranked) {
    if (selected.length === homeDefaultVisible) break;
    const count = counts.get(group) ?? 0;
    const guide = route.guideFamily ?? route.rating.sectionId;
    const boards = [route.rating.teamId];
    const families = [route.familyId, ...(route.relatedFamilyIds ?? [])];
    if (count >= homeRecommendationGroupLimit(group) || guides.has(guide) || claims.has(boards, families)) continue;
    claims.add(boards, families);
    guides.add(guide);
    counts.set(group, count + 1);
    selected.push({ ...route, group, dataTier: score.tier });
  }
  return selected;
}

function referenceRecommendations<T extends HomeRecommendationCandidate>(regular: T[]) {
  // Rank the automatic slate before applying owner positions, so a manual addition cannot consume an automatic slot.
  const automatic: T[] = [];
  const automaticFamilies = new Set<string>();
  const automaticBoards = new Set<string>();
  const automaticGuides = new Set<string>();
  const automaticCounts = new Map<RecommendationGroup, number>();
  for (const route of regular.filter(route => homeRecommendationEligible(route.rating)).sort(compareHomePerformance)) {
    if (automatic.length === homeDefaultVisible) break;
    const group = route.override ? route.defaultGroup ?? route.group : route.group;
    const key = group + ":" + route.rating.sectionId;
    const count = automaticCounts.get(group) ?? 0;
    if (count >= homeRecommendationGroupLimit(group) || automaticGuides.has(key) ||
        automaticBoards.has(route.rating.teamId) || automaticFamilies.has(route.familyId)) continue;
    automatic.push(route);
    automaticFamilies.add(route.familyId);
    automaticBoards.add(route.rating.teamId);
    automaticGuides.add(key);
    automaticCounts.set(group, count + 1);
  }
  return automatic;
}

export function selectRecommendationRoutes<T extends HomeRecommendationCandidate>(candidates: T[], ranked?: T[]) {
  // A scored slate has already passed the sample, review, family and capacity checks.
  // Do not fill it again by raw mean when an editor adds or moves a card.
  const order = new Map(ranked?.map((route, i) => [route.rating.teamId, i]));
  const compare = (a: T, b: T) => {
    if (!ranked || a.override === "pin" || b.override === "pin") return compareHomeRoutes(a, b);
    return (order.get(a.rating.teamId) ?? ranked.length) - (order.get(b.rating.teamId) ?? ranked.length)
      || compareHomeRoutes(a, b);
  };
  const groups: Record<RecommendationGroup, T[]> = { featured: [], reroll: [], fast8: [], fast9: [], heroAugment: [] };
  const claims = recommendationRouteClaims();
  const claimedGuides = new Set<string>();
  const guideKey = (route: T) => ranked
    ? route.guideFamily ?? route.rating.sectionId : route.group + ":" + route.rating.sectionId;
  const rank = (a: T, b: T) => homeSelectionPriority(a) - homeSelectionPriority(b) || compareHomeRoutes(a, b);
  const familyIds = (route: T) => [route.familyId, ...(route.relatedFamilyIds ?? [])];
  const isClaimed = (route: T) => (ranked && claimedGuides.has(guideKey(route))) ||
    claims.has([route.rating.teamId], familyIds(route));
  function claim(route: T) {
    groups[route.group].push(route);
    claimedGuides.add(guideKey(route));
    claims.add([route.rating.teamId], familyIds(route));
  }

  const featured = candidates.filter(route => route.group === "featured" && route.override !== "exclude");
  const featuredRank = (a: T, b: T) => (a.position ?? homeMaxFeatured + 1) - (b.position ?? homeMaxFeatured + 1) || rank(a, b);
  for (const route of featured.sort(featuredRank)) {
    if (groups.featured.length === homeRecommendationGroupLimit("featured")) break;
    if (!isClaimed(route)) claim(route);
  }

  const regular = candidates.filter(route => route.group !== "featured" && route.override !== "exclude" && !isClaimed(route));
  const automatic = ranked ?? referenceRecommendations(regular);
  const automaticByGuide = new Map(automatic.map(route => [guideKey(route), route]));
  const automaticByBoard = new Map(automatic.map(route => [route.rating.teamId, route]));
  const manual = regular.filter(route => route.override === "pin" || route.override === "include").sort(rank);
  for (const route of manual) {
    const key = guideKey(route);
    const auto = automaticByGuide.get(key);
    const sameBoard = automaticByBoard.get(route.rating.teamId);
    if (isClaimed(route) || claimedGuides.has(key) ||
        (sameBoard && sameBoard.rating.sectionId !== route.rating.sectionId) ||
        (!ranked && auto && route.position === undefined && route.launchOrder === undefined && compareHomeRoutes(auto, route) < 0)) continue;
    claim(route);
  }
  for (const route of automatic) {
    if (!isClaimed(route) && !claimedGuides.has(guideKey(route))) claim(route);
  }
  return recommendationGroups.flatMap(({ id }) => {
    const sorted = groups[id].sort(compare);
    const positioned = sorted.filter(route => route.position !== undefined)
      .sort((a, b) => a.position! - b.position!);
    const result = sorted.filter(route => route.position === undefined);
    let nextIndex = 0;
    for (const route of positioned) {
      const index = Math.min(Math.max(route.position! - 1, nextIndex), result.length);
      result.splice(index, 0, route);
      nextIndex = index + 1;
    }
    return result;
  });
}

export function familyBoardIds(stat: Pick<GuideFamilySmallSample, "teamId" | "landingTeamId" | "sharedTeamIds">, primaryTeamId?: string) {
  return [stat.landingTeamId, stat.teamId ?? primaryTeamId, ...(stat.sharedTeamIds ?? [])];
}

// Membership still matters when a native sample is too small or its batch is stale.
export function guideFamilyBoardIds(batch: GuideFamilyBatch, seasonId: string, sectionId: string, primaryTeamId?: string) {
  if (batch.seasonId !== seasonId) return new Set<string>();
  return new Set([...batch.rows, ...(batch.smallSamples ?? [])]
    .filter(stat => stat.sectionId === sectionId)
    .flatMap(stat => familyBoardIds(stat, primaryTeamId))
    .filter(id => id !== undefined));
}

export function familyRosterMatches(stat: Pick<GuideFamilyStat, "boardSignatures">, team: Team) {
  return !team.publishedRosterNeedsReview &&
    (!team.publishedRosterChanged || stat.boardSignatures?.[team.id] === boardQuerySignature(team.pieces));
}

export function guideFamilyRows(batch: GuideFamilyBatch, seasonId: string, sectionId: string, teams: Team[],
  { includeSmallSamples = false, includeGuideOnly = true, includeTrendOnly = false } = {}) {
  if (batch.seasonId !== seasonId || !batch.patch || !batch.updatedAt || batch.days < 1) return [];
  const visibleTeams = includeGuideOnly ? teams : teams.filter(team => !team.guideOnly);
  const rows: GuideFamilySmallSample[] = includeSmallSamples ? [...batch.rows, ...(batch.smallSamples ?? [])] : batch.rows;
  return rows.flatMap(stat => {
    const countOnly = includeSmallSamples && Number.isSafeInteger(stat.games) && stat.games > 0 && stat.games < guideFamilyMinGames;
    if (stat.sectionId !== sectionId || (stat.trendOnly && !includeTrendOnly) ||
      (!countOnly && recommendationTier(stat) === "review")) return [];
    const team = stat.teamId ? visibleTeams.find(t => t.id === stat.teamId) : teams[0];
    if (!team || (!includeGuideOnly && team.guideOnly) || !familyRosterMatches(stat, team)) return [];
    // The collector has not checked alternate board links for count-only samples.
    const ids = new Set(countOnly ? [team.id] : familyBoardIds(stat, team.id));
    const boards = [...ids].flatMap(id => visibleTeams.find(option => option.id === id && familyRosterMatches(stat, option)) ?? []);
    return [{ stat: stat as GuideFamilyStat, team, boards }];
  });
}
