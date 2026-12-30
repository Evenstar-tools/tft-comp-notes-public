import batch from "@/data/guide-placement.json";
import coreData from "@/data/patch-recommendation-stats.json";
import currentPatch from "@/data/current-patch.json";
import { season } from "@/data";
import { canRankRecommendations, type GuideFamilyBatch, type RecommendationStats } from "@/domain/guide-family-stats";
import { allowsWebGuideStats, findPlacement, isApprovedSystemSample, placementEvidenceKind, placementRating, type GuideFeature, type GuideFeatureSystem, type PlacementBatch, type PlacementRating, type PlacementRecord } from "@/domain/guide-placement";
import type { OverviewUnapprovedCore } from "@/domain/comp-overview";
import { normalizeRank, rankFromUrl } from "@/domain/rank-scope.mjs";
import { featureReviewReason } from "@/domain/guide-features.mjs";
import { resolveGuideFeature } from "@/domain/guide-feature-condition";
import { guideBoardSwaps, guideHeaderCoreSample, guideStageEvidenceOnly, guideSystemDisplayBoards, guideSystems, systemMeanTone } from "@/domain/guide-variant-strip";
import { boardLevel, primaryFirst } from "@/domain/guide-reading";
import { AD_GRAVES_BOARD_IDS } from "@/domain/guide-identities";
import { oceanGravesGuideId, oceanGravesUnlockBoardId } from "@/domain/guide-reading";
import { boardPopulation, traitCounts } from "@/domain/team";
import { heroAugmentCategory, heroAugmentForGuide } from "@/domain/hero-augments";
import type { Section } from "@/domain/document";
import type { Team } from "@/domain/types";
import { isLiveLaunchTransition, isOfficialEdition, sameEdition } from "@/domain/version-updates";
import { formatGameCount } from "@/lib/game-count";

const coreStats: RecommendationStats = coreData;
const placementBatch = batch as PlacementBatch;
const activeRank = normalizeRank(currentPatch.tierFilter);
const systemSampleTeams = new Set(placementBatch.records.filter(row => row.systemSample)
  .map(row => row.conditions?.teamId));
const detailCoreSamples = placementBatch.records.filter(row => row.detailOnly && row.sampleLabel &&
  row.conditions?.kind === "core" && row.conditions.population === undefined && !row.conditions.augmentId &&
  !row.promotionCore && !row.referencesAugment && !row.featureOf && !row.windowHours);
const featureSamples = placementBatch.records.filter(row => row.featureOf);
const metaTftPatch: { patch: string; bPatch?: string } = currentPatch.metaTftPatch;
const placementScopes = ["fixed", "core", "lineup", "augment", "promotion"] as const;
type PlacementScope = typeof placementScopes[number];
const scopedBatches = new Map(placementScopes.map(scope => [scope, {
  ...placementBatch,
  records: placementBatch.records.filter(record => scope === "promotion"
    ? Boolean(record.promotionCore && record.detailOnly && placementEvidenceKind(record) === "core" && record.conditions?.population !== undefined && record.conditions?.teamId)
    : placementEvidenceKind(record) === scope && (scope !== "core" || !record.detailOnly)),
}]));
const completedCategories = new Set(["completed", "artifact", "radiant", "support"]);
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const boardSampleTeams = new Set([
  "00000000-0000-4000-8000-000000001251",
  "00000000-0000-4000-8000-000000001252",
  "00000000-0000-4000-8000-000000001253",
  "00000000-0000-4000-8000-000000000105",
  "00000000-0000-4000-8000-000000000082",
  "752a22a6-a1e1-4c6a-b4ab-a66ae4fc3b80",
  "83cebafb-502e-4f5d-8a17-db9871730b44",
  ...AD_GRAVES_BOARD_IDS,
]);

export function guideStatsLaunch(edition: string) {
  return isLiveLaunchTransition(currentPatch) && sameEdition(edition, currentPatch.seasonId);
}

export function currentGuidePlacementBatch(edition: string) {
  return sameEdition(edition, currentPatch.seasonId) && placementBatch.build === currentPatch.build &&
    placementBatch.patch === "Ranked " + metaTftPatch.patch + (metaTftPatch.bPatch ?? "");
}

function matchesActivePlacementWindow(record: PlacementRecord) {
  return !record.sourcePeriod && rankFromUrl(record.url) === activeRank &&
    (record.windowHours || new URL(record.url).searchParams.get("days") === String(currentPatch.patchWindowDays));
}

export function guideDetailCorePlacements(section: Section, team: Team, edition: string) {
  if (!currentGuidePlacementBatch(edition) || team.publishedRosterNeedsReview || !allowsWebGuideStats(section, team.id)) return [];
  const roster = new Set(team.pieces.map(piece => piece.unitId));
  return detailCoreSamples.filter(record => record.sectionId === section.id && record.games > 0 &&
    record.conditions?.teamId === team.id &&
    (!record.build || record.build === currentPatch.build) &&
    (currentPatch.patchWindowDays === undefined ? !record.sourcePeriod : matchesActivePlacementWindow(record)) &&
    record.conditions.coreRoster?.every(id => roster.has(id))).map(record => placementRating(placementBatch, record));
}

// Only share all-level comparisons across stages of the same guide route.
export function guideStarComparisons(section: Section, boards: Team[], edition: string) {
  const seen = new Set<string>();
  return boards.flatMap(board => guideDetailCorePlacements(section, board, edition))
    .filter((sample): sample is PlacementRating & { mean: number; sampleLabel: string } => {
      if (!sample.sampleLabel || sample.mean === undefined || !sample.conditions?.units?.some(unit => unit.stars === 3) || seen.has(sample.url)) return false;
      seen.add(sample.url);
      return true;
    });
}

export function guideFeaturesForSystem(system: GuideFeatureSystem, mean: number, edition: string): GuideFeature[] {
  if (!sameEdition(edition, currentPatch.seasonId) || placementBatch.build !== currentPatch.build ||
      !placementBatch.edition || !edition.startsWith(placementBatch.edition + ".")) return [];
  return featureSamples.flatMap(row => {
    const ref = row.featureOf;
    if (!ref || row.sourcePeriod || ref.sectionId !== system.sectionId || ref.teamId !== system.teamId || ref.clusterId !== system.clusterId ||
        !row.sampleScope || row.mean === undefined || row.winRate === undefined || featureReviewReason(row, mean)) return [];
    const feature = resolveGuideFeature(row);
    return feature ? [{ ...feature, mean: row.mean, games: row.games, winRate: row.winRate }] : [];
  });
}

export function teamPlacement(team: Team, section: Section, scope?: PlacementScope, { includeEmpty = false, systemOnly = false } = {}) {
  if (systemOnly && !systemSampleTeams.has(team.id)) return;
  if (section.webStageStats?.[team.id] && boardLevel(section, team) !== boardPopulation(team)) return;
  const augment = heroAugmentForGuide(section);
  if ((section.category === heroAugmentCategory && !augment) || (team.publishedRosterNeedsReview && scope !== "augment")) return;
  const augmentId = systemOnly || scope === "fixed" || scope === "promotion" ? undefined : augment?.name;
  const data = section.gameData ?? season;
  const traitLevels = Object.fromEntries(traitCounts(team.pieces, data.units, data.traits, data.items).map(({ id, level }) => [id, level]));
  const samples = (scope && scopedBatches.get(scope)) || placementBatch;
  if (isOfficialEdition(data.id) && sameEdition(data.id, currentPatch.seasonId) && !currentGuidePlacementBatch(data.id)) return;
  const allowWebStats = allowsWebGuideStats(section, team.id);
  const wholePatch = isOfficialEdition(data.id) && sameEdition(data.id, currentPatch.seasonId) && currentPatch.patchWindowDays !== undefined;
  const eligibleSamples = !wholePatch && !systemOnly && allowWebStats ? samples : {
    ...samples, records: samples.records.filter(record => (!systemOnly || record.systemSample) && (allowWebStats || !record.webGuide) &&
      (!wholePatch || matchesActivePlacementWindow(record))),
  };
  const visibleSamples = guideStatsLaunch(data.id) ? {
    ...samples,
    records: eligibleSamples.records.filter(record => !record.sourcePeriod && record.games >=
      (placementEvidenceKind(record) === "augment" ? 1 : samples.minGames)),
  } : eligibleSamples;
  return findPlacement(visibleSamples, team.pieces.map(piece => piece.unitId), boardPopulation(team), {
    edition: data.id,
    augmentId,
    teamId: team.id,
    requireBoundFull: scope !== "promotion" && scope !== "core" &&
      (section.webStageStats?.[team.id] !== undefined || section.reroll?.added.includes(team.id)),
    preferBoundCore: scope === "core" || scope === "promotion",
    includeEmpty,
    traitLevels,
    completedItems: augmentId ? new Set(data.items.filter(item => completedCategories.has(item.category ?? "") &&
      !/ThiefsGloves/i.test(item.id)).map(item => item.id)) : undefined,
    pieces: team.pieces,
  });
}

export type GuideCorePlacement = Pick<PlacementRating,
  "games" | "totalFinishes" | "mean" | "topFourRate" | "winRate" | "conditions" | "referencesAugment" |
  "patch" | "date" | "sampleNote" | "window" | "url" | "sampleScope" | "tone" | "systemSample" | "allowLowAppearance" |
  "build" | "sourcePeriod" | "queryParts" | "detailOnly" | "promotionCore" | "windowHours">;

// Show a settlement breakdown only for the same all-level query, never an exact board or a different carry.
export function guideSettlementLevels(section: Section, boards: Team[], core?: GuideCorePlacement) {
  if (!core?.systemSample || !core.conditions?.equippedCarry || core.sourcePeriod || !core.url) return [];
  const filters = (url: string) => JSON.stringify([...new URL(url).searchParams].filter(([key]) => key !== "level").sort());
  const base = filters(core.url);
  const levels = boards.flatMap(board => {
    const row = teamPlacement(board, section, "promotion");
    const level = row?.conditions?.population;
    if (!row || !level || row.sourcePeriod || row.date !== core.date || row.conditions?.teamId !== board.id ||
        row.games < placementBatch.minGames || row.mean === undefined || filters(row.url) !== base) return [];
    return [{ level, games: row.games, mean: row.mean, topFourRate: row.topFourRate }];
  }).sort((a, b) => a.level - b.level);
  return levels.length >= 2 && new Set(levels.map(r => r.level)).size === levels.length ? levels : [];
}

export function guideCorePlacement(section: Section, boards: Team[], entryId: string | undefined,
  { boundOnly = false, systemOnly = false } = {}): GuideCorePlacement | undefined {
  const ordered = primaryFirst(boards, entryId);
  if (placementBatch.build === currentPatch.build) {
    const select = (approved: boolean) => guideHeaderCoreSample(ordered, board => {
      const sample = approved ? teamPlacement(board, section, "core", { systemOnly: true }) :
        teamPlacement(board, section, "core") ?? teamPlacement(board, section, "lineup");
      if (approved && !isApprovedSystemSample(sample)) return;
      return !boundOnly || sample?.conditions?.teamId === board.id ? sample : undefined;
    }, placementBatch.minGames);
    const system = ordered.some(team => systemSampleTeams.has(team.id)) ? select(true) : undefined;
    if (system || systemOnly) return system;
    const core = select(false);
    if (core) return core;
  }
  if (systemOnly || !canRankRecommendations(coreStats, (section.gameData ?? season).id, currentPatch)) return;
  for (const board of ordered) {
    const row = coreStats.rows.find(entry => entry.sectionId === section.id && entry.teamId === board.id);
    if (board.publishedRosterChanged || board.publishedRosterNeedsReview || !row || row.games < placementBatch.minGames) continue;
    return {
      ...row, conditions: { kind: "core" },
      patch: coreStats.patch, window: `近 ${coreStats.hours} 小时`,
      tone: systemMeanTone(row.mean),
    };
  }
}

/** A route can keep its shared ranking while a selected board has different evidence. */
export function guideBoardCorePlacement(section: Section, board: Team, routeCore: GuideCorePlacement | undefined, swap: boolean) {
  const fixedStatsOnly = guideStageEvidenceOnly(section, board.id);
  const own = (swap || fixedStatsOnly || board.publishedRosterChanged) && !board.publishedRosterNeedsReview &&
    section.webStageStats?.[board.id] === undefined && !(fixedStatsOnly && board.publishedRosterChanged)
    ? guideCorePlacement(section, [board], board.id, { boundOnly: true, systemOnly: true }) : undefined;
  const missingCarry = swap && routeCore?.conditions?.coreRoster?.some(id => !board.pieces.some(piece => piece.unitId === id));
  const preferredCore = own ?? (missingCarry || fixedStatsOnly || board.publishedRosterNeedsReview || board.publishedRosterChanged
    ? undefined : routeCore);
  return { preferredCore, fixedStatsOnly, swapCore: swap ? own : undefined, missingCarry };
}

export function guideDirectoryCorePlacements(section: Section, teams: Team[], data: GuideFamilyBatch, reviewedRollingPatch?: string,
  { systemOnly = false } = {}) {
  const ratings = new Map<string, GuideCorePlacement>();
  const hasSystemCore = teams.some(team => systemSampleTeams.has(team.id));
  if (systemOnly && !hasSystemCore) return ratings;
  const systems = guideSystems(section, data, (section.gameData ?? season).id, currentPatch, placementBatch.minGames, reviewedRollingPatch);
  const teamsById = new Map(teams.map(team => [team.id, team]));
  for (const { stat, boardIds, teamId } of systems) {
    if (stat && !hasSystemCore) continue;
    const boards = boardIds.flatMap(id => {
      const board = teamsById.get(id);
      return board ? [board] : [];
    });
    const core = guideCorePlacement(section, boards, teamId, { systemOnly: systemOnly || !!stat });
    if (!core || (stat && !isApprovedSystemSample(core))) continue;
    // Tier and recommendation callers use the route's original IDs, even for independently measured swaps.
    if (systemOnly) {
      for (const id of boardIds) ratings.set(id, core);
      continue;
    }
    for (const board of boards) {
      const { swapIds } = guideBoardSwaps(section, guideSystemDisplayBoards(section, boards, board));
      const { preferredCore } = guideBoardCorePlacement(section, board, core, swapIds.has(board.id));
      if (preferredCore) ratings.set(board.id, preferredCore);
    }
  }
  return ratings;
}

/** Keep the guide header sample and describe its actual filters in tier details. */
export function guideUnrankedSample(section: Section, teams: Team[]): OverviewUnapprovedCore | undefined {
  const core = guideCorePlacement(section, teams, teams[0]?.id);
  if (!core || core.mean === undefined || core.winRate === undefined || core.topFourRate === undefined) return;
  const level = URL.canParse(core.url) && new URL(core.url).searchParams.get("level");
  const fallback = core.conditions?.kind === "core" ? "核心样本" : level ? level + " 级名单共现" : "名单共现";
  return {
    games: core.games, mean: core.mean, winRate: core.winRate, topFourRate: core.topFourRate,
    scope: [core.sampleScope || fallback, core.window !== placementBatch.window && core.window].filter(Boolean).join(" · "),
  };
}

export function recommendationBoardSample(team: Team, section: Section, scope: "fixed" | "core", build?: string) {
  if (!boardSampleTeams.has(team.id) || placementBatch.build !== build) return;
  const sample = teamPlacement(team, section, scope);
  if (sample?.conditions?.teamId !== team.id || sample.sourcePeriod || sample.mean === undefined ||
    sample.topFourRate === undefined || sample.winRate === undefined) return;
  return {
    sectionId: section.id, teamId: team.id, name: section.title, url: sample.url, games: sample.games,
    mean: sample.mean, topFourRate: sample.topFourRate, winRate: sample.winRate,
    label: scope === "core" ? "核心样本" : "固定盘",
    date: sample.date, sampleNote: sample.sampleNote,
    sampleScope: [sample.patch, sample.sampleScope].filter(Boolean).join(" · "),
  };
}


export function rankedOceanBoards(teams: Team[], section: Section) {
  if (section.id !== oceanGravesGuideId) return;
  return teams.filter(board => board.id !== oceanGravesUnlockBoardId).map(board => {
    const sample = teamPlacement(board, section, "fixed");
    const exact = !sample?.sourcePeriod && sample?.conditions?.kind === "full" && sample.conditions.teamId === board.id;
    return { board, sample: exact ? sample : undefined };
  }).sort((a, b) => (a.sample?.mean ?? Infinity) - (b.sample?.mean ?? Infinity)
    || (b.sample?.games ?? 0) - (a.sample?.games ?? 0));
}

export function PlacementBadge({ rating, id }: { rating?: PlacementRating; id?: string }) {
  if (!rating?.games) return null;
  const games = formatGameCount(rating.games) + " 场";
  const limited = rating.mean === undefined;
  const kind = placementEvidenceKind(rating);
  const smallFixedSample = kind === "fixed" && rating.games < placementBatch.minGames;
  const label = { fixed: "棋盘均名", core: "核心均名", lineup: "名单共现均名", augment: "强化样本均名" }[kind];
  const description = rating.referencesAugment ? "按主 C 实际出装识别的棋盘样本" : limited ? "样本不足"
    : kind !== "fixed" || rating.sampleLabel ? [rating.patch, rating.date, rating.sampleScope].filter(Boolean).join(" · ") : undefined;
  return <span id={id} className={"guide-placement " + rating.tone + (rating.referencesAugment ? " is-reference" : "")}
    title={description}>
    {rating.sourcePeriod && <span>历史 · </span>}
    {rating.mean === undefined ? <span>{games}{kind === "augment" ? "" : " · 少量样本"}</span> : <><span>{rating.referencesAugment ? "同装均名" : kind === "lineup" ? label : rating.sampleLabel ?? label}</span> <strong>{rating.mean.toFixed(2)}</strong><small>{games}{smallFixedSample && " · 少量样本"}</small></>}
  </span>;
}

export function PlacementRates({ rating, stage }: { rating?: PlacementRating; stage: boolean }) {
  if (!rating) return null;
  const rates = rating.mean !== undefined && !rating.referencesAugment && rating.topFourRate !== undefined && rating.winRate !== undefined
    ? [["前四", percent.format(rating.topFourRate)], ["登顶", percent.format(rating.winRate)]]
    : [];
  if (!stage && !rates.length) return null;
  return <p className="guide-placement-rates">
    {stage && <span>过渡盘结算</span>}
    {rates.map(([label, value]) => <span key={label}>{label} <b>{value}</b></span>)}
  </p>;
}

export function PlacementMethod({ rating }: { rating?: PlacementRating }) {
  if (!rating?.games) return null;
  const kind = placementEvidenceKind(rating);
  const scope = rating.sampleScope || (kind === "lineup" ? "含本盘名单"
    : kind === "core" ? "仅限核心与条件" : `${rating.population} 级结算 · 固定本盘名单`);
  return <div className="placement-method">
    <p>{scope}</p>
    <a href={rating.url} target="_blank" rel="noreferrer">MetaTFT ↗</a>
    <span> · {[rating.patch, rating.referencesAugment && "按主 C 出装识别", rating.date].filter(Boolean).join(" · ")}</span>
  </div>;
}
