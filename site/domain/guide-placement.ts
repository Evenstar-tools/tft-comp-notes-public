import type { Section } from "./document";
import { boardPopulation } from "./team.ts";
import type { Team } from "./types";
import { tierPerformance } from "./trait-performance.ts";

type SampleUnit = { unitId: string; stars?: number | number[]; items?: number; completedItems?: number; itemIds?: string[] };
export type GuideFeatureSystem = { sectionId: string; teamId: string; clusterId?: string };
export type GuideFeatureCondition = { kind: "emblem" | "radiant" | "artifact"; name: string; holder: string } |
  { kind: "augment"; name: string; holder?: never };
export type GuideFeature = { name: string; holderName?: string; mean: number; games: number; winRate: number };
type SampleBoard = {
  edition?: string;
  augmentId?: string;
  teamId?: string;
  requireBoundFull?: boolean;
  preferBoundCore?: boolean;
  includeEmpty?: boolean;
  traitLevels?: Record<string, number>;
  completedItems?: ReadonlySet<string>;
  pieces: { unitId: string; stars: number; items: string[] }[];
};

export interface PlacementRecord {
  sectionId?: string;
  population: number;
  roster: string[];
  querySignature?: string;
  webGuide?: true;
  games: number;
  mean?: number;
  topFourRate?: number;
  winRate?: number;
  placementCounts?: number[];
  url: string;
  sampleScope?: string;
  sampleNote?: string;
  sampleLabel?: string;
  systemSample?: true;
  // Owner approval for a specific system core to rank even below the appearance floor.
  allowLowAppearance?: true;
  // Unfiltered Explorer finishes captured alongside this system sample.
  totalFinishes?: number;
  featureOf?: GuideFeatureSystem;
  feature?: GuideFeatureCondition;
  featureReference?: {
    url: string; games: number; mean?: number; sampleScope?: string; observedOn?: string;
    placementCounts?: number[];
    queryParts?: { url: string; excludeUrl?: string }[];
  };
  queryParts?: { url: string; excludeUrl?: string }[];
  detailOnly?: boolean;
  promotionCore?: boolean;
  observedOn?: string;
  build?: string;
  windowHours?: number;
  sourcePeriod?: { patch: string; window: string };
  boardObservation?: {
    patchId: string;
    title: string;
    play: string;
    guide?: string;
    cores?: string[];
  };
  referencesAugment?: string;
  augmentBuild?: { teamId: string; label: string; kind: "guide" | "observed" };
  conditions?: {
    kind: "core" | "full";
    teamId?: string;
    coreRoster?: string[];
    population?: number;
    trait?: { id: string; level: number };
    traits?: Record<string, number>;
    // Exact Explorer filters when the board breakpoint does not identify one source token.
    traitTiers?: Record<string, string[]>;
    traitPartition?: {
      id: string;
      tiers: { level: number; traits?: Record<string, number>; additionalUnits?: string[]; excludeUnits?: string[] }[];
    };
    units?: SampleUnit[];
    equippedCarry?: string | [string, string];
    roleItemFilter?: { unitId: string; mode: "requiredEmblem" | "exclude"; itemIds: string[] };
    carryLoadout?: { unitId: string; includeItems: string[]; excludeItems: string[] };
    augmentId?: string;
  };
}

export interface PlacementBatch {
  patch: string;
  window: string;
  sampleStatus?: "pending";
  date?: string;
  edition?: string;
  build?: string;
  minGames: number;
  greenThrough: number;
  redFrom: number;
  records: PlacementRecord[];
  renataNasusReference?: { url: string; observedOn?: string; placementCounts?: number[] };
  boardComparisons?: {
    sectionId: string;
    label?: string;
    teamId?: string;
    coreRoster: string[];
    samples: { label: string; scope: string; url: string; observedOn: string; placementCounts: number[] }[];
  }[];
  formationComparisons?: FormationComparison[];
}

// The roster's population describes the board. Only an explicit filter limits the finishers.
export function isLevelScopedPlacement(record: Pick<PlacementRecord, "conditions" | "queryParts"> & { url?: string }) {
  const hasLevel = (url?: string) => !!url && URL.canParse(url) && new URL(url).searchParams.has("level");
  return record.conditions?.population !== undefined || hasLevel(record.url) ||
    !!record.queryParts?.some(part => hasLevel(part.url) || hasLevel(part.excludeUrl));
}

export function isApprovedSystemSample(sample?: Pick<PlacementRecord,
  "systemSample" | "conditions" | "games" | "mean" | "winRate" | "topFourRate" | "detailOnly" | "promotionCore" |
  "sourcePeriod" | "windowHours" | "referencesAugment" | "queryParts"> & { url?: string }) {
  return sample?.systemSample === true && sample.conditions?.kind === "core" &&
    !isLevelScopedPlacement(sample) && !sample.conditions.augmentId &&
    !sample.detailOnly && !sample.promotionCore && !sample.sourcePeriod && !sample.windowHours && !sample.referencesAugment &&
    Number.isSafeInteger(sample.games) && sample.games >= 100 && sample.mean !== undefined &&
    Number.isFinite(sample.mean) && sample.mean >= 1 && sample.mean <= 8 &&
    sample.winRate !== undefined && sample.topFourRate !== undefined &&
    Number.isFinite(sample.winRate) && Number.isFinite(sample.topFourRate) &&
    sample.winRate >= 0 && sample.winRate <= sample.topFourRate && sample.topFourRate <= 1;
}

type FormationSample = { url: string; placementCounts: number[] };
export type FormationFamilyReference = FormationSample & { name: string; checkedAt: string; windowHours: number; patch?: string; build?: string; window?: string };

export type FormationComparison = {
  edition: string;
  patch: string;
  build?: string;
  windowHours: number;
  window?: string;
  checkedAt: string;
  population: number;
  condition: string;
  exclusions: string;
  coreSummary?: FormationSample & { label: string };
  boards: {
    name: string;
    roster: string[];
    sample: FormationSample;
    familyReference?: FormationFamilyReference;
    subset?: { condition: string; remainder: string; sample: FormationSample };
  }[];
};

export function formationSourcePeriod(
  sample: { patch?: string; build?: string; window?: string; windowHours: number },
  current: { patch: string; build: string },
) {
  const patch = sample.patch ?? "补丁未记录";
  const historical = patch.replace(/^(?:PBE|Ranked)\s+/i, "") !== current.patch ||
    Boolean(sample.build && sample.build !== current.build);
  const window = sample.window === "仅当前构建"
    ? (sample.build ? "构建 " + sample.build : "构建未记录")
    : sample.window ?? "滚动 " + sample.windowHours + " 小时";
  return { patch, window, historical };
}

export function placementEvidenceKind(record: Pick<PlacementRecord, "url" | "conditions" | "referencesAugment">) {
  if (record.referencesAugment || record.conditions?.augmentId) return "augment";
  if (record.conditions?.kind === "core") return "core";
  // Older records include the entire roster in `tab=units` queries. Those match co-occurrence.
  return URL.canParse(record.url) && new URL(record.url).searchParams.get("tab") === "comps" ? "fixed" : "lineup";
}

export function formationComparisonFor(groups: FormationComparison[], edition: string, roster: string[], population: number) {
  const identity = [...roster].sort().join(",");
  for (const group of groups) {
    if (population !== group.population || (edition !== group.edition && !edition.startsWith(group.edition + "."))) continue;
    const board = group.boards.find(entry => [...entry.roster].sort().join(",") === identity);
    if (board) return { group, board };
  }
}

export function remainingPlacements(total: number[], subset: number[]) {
  if (total.length !== 8 || subset.length !== 8 ||
      !total.every((count, i) => Number.isSafeInteger(count) && Number.isSafeInteger(subset[i]) && subset[i] >= 0 && count >= subset[i])) return;
  return total.map((count, i) => count - subset[i]);
}

export type PlacementRating = PlacementRecord & {
  tone: "strong" | "middle" | "weak" | "limited";
  patch: string;
  window: string;
  date?: string;
};

export function fixedBoardPlacementDetail(rating: PlacementRating): PlacementRating {
  const kind = placementEvidenceKind(rating);
  // Only the detail view may recover rates from 50+ fixed-board finishes. Rankings still use batch.minGames.
  if (kind === "fixed" && rating.games < 50) {
    return { ...rating, mean: undefined, topFourRate: undefined, winRate: undefined, tone: "limited" };
  }
  if (rating.mean !== undefined || (kind !== "fixed" && !(rating.promotionCore && rating.detailOnly && kind === "core"))) return rating;
  const result = tierPerformance(rating.placementCounts);
  if (!result || result.games !== rating.games) return rating;
  return { ...rating, mean: result.mean, topFourRate: result.top4, winRate: result.win };
}

export function augmentLoadout(record: PlacementRecord) {
  if (!record.referencesAugment || !record.augmentBuild) return;
  return record.conditions?.units?.find((rule): rule is SampleUnit & {itemIds: string[]} =>
    rule.stars === 3 && rule.completedItems === 3 && rule.itemIds?.length === 3);
}

export type AugmentBoard = NonNullable<PlacementRecord["augmentBuild"]> & {
  sourcePeriod?: PlacementRecord["sourcePeriod"];
  games: number;
  mean?: number;
  url: string;
  date: string;
  unitId: string;
  itemIds: string[];
};

export function augmentBoardSamples(records: PlacementRecord[], defaultDate = "") {
  const byName: Record<string, AugmentBoard[]> = {};
  for (const record of records) {
    const name = record.referencesAugment;
    const build = record.augmentBuild;
    const gear = augmentLoadout(record);
    if (!name || !build || !gear || (!record.games && build.kind === "observed")) continue;
    (byName[name] ??= []).push({
      ...build, games: record.games, mean: record.mean, url: record.url, date: record.observedOn ?? defaultDate,
      unitId: gear.unitId, itemIds: gear.itemIds, sourcePeriod: record.sourcePeriod,
    });
  }
  return byName;
}

/** The author supplies the first board. A tie or an incompatible sample keeps that preference. */
export function byBestMean<T extends { rating?: PlacementRating }>(first: T, candidates: T[]): T {
  const scope = first.rating?.sampleScope ?? "";
  return candidates.reduce((best, board) => {
    const rating = board.rating;
    if (!rating || rating.sourcePeriod || rating.mean === undefined || (rating.sampleScope ?? "") !== scope) return best;
    return best.rating?.mean === undefined || best.rating.sourcePeriod || rating.mean < best.rating.mean ? board : best;
  }, first);
}

export const heroAugmentSortingMinGames = 20;
type PlacementSample = Pick<Partial<PlacementRecord>, "mean" | "games" | "sourcePeriod">;
type PlacementSortTier = "ranked" | "low" | "missing";
function hasSortMean(rating: PlacementSample | undefined): rating is PlacementSample & { mean: number } {
  return !rating?.sourcePeriod && rating?.mean !== undefined && Number.isFinite(rating.mean);
}

export function placementSortTier(rating: PlacementSample | undefined, minimumGames = 100): PlacementSortTier {
  if (!hasSortMean(rating)) return rating?.games ? "low" : "missing";
  return rating.games !== undefined && rating.games < minimumGames ? "low" : "ranked";
}

export function orderByPlacement<T extends { rating?: PlacementSample }>(entries: T[], minimumGames = 100) {
  return [...entries].sort((a, b) => {
    const aRating = a.rating, bRating = b.rating;
    const aRated = hasSortMean(aRating), bRated = hasSortMean(bRating);
    if (!aRated || !bRated) return Number(bRated) - Number(aRated);
    const aLow = placementSortTier(aRating, minimumGames) === "low";
    const bLow = placementSortTier(bRating, minimumGames) === "low";
    return Number(aLow) - Number(bLow) || aRating.mean - bRating.mean || (bRating.games ?? 0) - (aRating.games ?? 0);
  });
}

export function isLowWinRate(rating?: PlacementRating) {
  return !rating?.sourcePeriod && rating?.tone === "weak" && rating.winRate !== undefined && rating.winRate < 0.05;
}

export function allowsWebGuideStats(section: Pick<Section, "statsTeamIds" | "webStageStats">, teamId: string) {
  return section.webStageStats?.[teamId] ?? section.statsTeamIds?.includes(teamId) ?? true;
}

export function currentFixedBoardStats(batch: PlacementBatch, build: string, edition: string, team: Team) {
  if (batch.build !== build || batch.sampleStatus === "pending") return;
  const records = batch.records.filter(record => !record.sourcePeriod && !record.boardObservation &&
    record.conditions?.teamId === team.id && placementEvidenceKind(record) === "fixed");
  return findPlacement({ ...batch, records }, team.pieces.map(piece => piece.unitId), boardPopulation(team), {
    edition, teamId: team.id, requireBoundFull: true, includeEmpty: true, pieces: team.pieces,
  });
}

export function findPlacement(batch: PlacementBatch, roster: string[], population: number, board?: SampleBoard): PlacementRating | undefined {
  if (batch.edition && (!board?.edition ||
      (board.edition !== batch.edition && !board.edition.startsWith(batch.edition + ".")))) return;
  const identity = [...roster].sort().join(",");
  function matches(entry: PlacementRecord) {
    if (entry.build && entry.build !== batch.build) return false;
    if (entry.featureOf) return false;
    const scope = entry.conditions;
    if (board?.requireBoundFull && (!board.teamId || scope?.kind !== "full" || scope.teamId !== board.teamId)) return false;
    if ((scope?.augmentId ?? entry.referencesAugment) !== board?.augmentId) return false;
    if (scope?.teamId && scope.teamId !== board?.teamId) return false;
    if (entry.referencesAugment) {
      const loadout = augmentLoadout(entry);
      if (!loadout || entry.augmentBuild?.teamId !== board?.teamId || !board?.pieces.some(piece =>
        piece.unitId === loadout.unitId && piece.stars === 3 &&
        [...piece.items].sort().join(",") === [...loadout.itemIds].sort().join(","))) return false;
    }
    if (scope?.population !== undefined && scope.population !== population) return false;
    if (scope?.trait && board?.traitLevels?.[scope.trait.id] !== scope.trait.level) return false;
    if (scope?.traits && Object.entries(scope.traits).some(([id, level]) => board?.traitLevels?.[id] !== level)) return false;
    if (scope?.kind === "core") {
      if (!scope.coreRoster?.length || !scope.coreRoster.every(id => roster.includes(id))) return false;
    } else if (entry.population !== population || [...entry.roster].sort().join(",") !== identity) {
      return false;
    }
    if (!scope) return !entry.sampleScope;
    return !!board && (scope.units ?? []).every(rule => board.pieces.some(piece =>
      piece.unitId === rule.unitId && (Array.isArray(rule.stars) ? rule.stars.includes(piece.stars) : rule.stars === undefined || piece.stars === rule.stars) &&
      (rule.items === undefined || piece.items.length === rule.items) &&
      (rule.completedItems === undefined || piece.items.filter(id => board.completedItems?.has(id)).length === rule.completedItems) &&
      (rule.itemIds ?? []).every(id => piece.items.includes(id))));
  }
  const hasMean = (entry: PlacementRecord) => usablePlacementMean(batch, entry) !== undefined;
  const preferredCore = (entry: PlacementRecord) => Number(Boolean(
    board?.preferBoundCore && entry.conditions?.kind === "core" && entry.conditions.teamId,
  ));
  const candidates = batch.records.filter(matches).sort((a, b) =>
    Number(!!a.referencesAugment) - Number(!!b.referencesAugment) ||
    preferredCore(b) - preferredCore(a) ||
    Number(!!a.detailOnly) - Number(!!b.detailOnly) ||
    (board?.preferBoundCore ? Number(isApprovedSystemSample(b)) - Number(isApprovedSystemSample(a)) : 0) ||
    Number(a.conditions?.kind === "core") - Number(b.conditions?.kind === "core"));
  const fresh = candidates.filter(entry => !entry.sourcePeriod);
  const period = fresh.length ? fresh : candidates;
  const record = period.find(hasMean) ?? period.find(entry => entry.games > 0) ??
    (board?.includeEmpty ? period.find(entry => entry.games === 0) : undefined);
  return record && placementRating(batch, record);
}

function usablePlacementMean(batch: PlacementBatch, record: PlacementRecord) {
  const threshold = record.conditions?.augmentId || record.referencesAugment ? 1 : batch.minGames;
  return record.games >= threshold && record.mean !== undefined &&
    Number.isFinite(record.mean) && record.mean >= 1 && record.mean <= 8 ? record.mean : undefined;
}

export function placementRating(batch: PlacementBatch, record: PlacementRecord): PlacementRating {
  const mean = usablePlacementMean(batch, record);
  const tone = mean === undefined || record.games < batch.minGames || record.referencesAugment || record.sourcePeriod ? "limited"
    : mean <= batch.greenThrough ? "strong" : mean >= batch.redFrom ? "weak" : "middle";
  const { patch, window } = record.sourcePeriod ?? {
    patch: batch.patch, window: record.windowHours ? `近 ${record.windowHours} 小时 · 构建 ${record.build}` : batch.window,
  };
  return { ...record, mean, tone, patch, window, date: record.observedOn ?? batch.date };
}
