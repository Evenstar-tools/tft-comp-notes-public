import { formatGameCount } from "../lib/game-count.ts";
import type { Section } from "./document";
import { sectionTeams } from "./document-flow.ts";
import { guideSubstitutions } from "./guide-choices.ts";
import { currentFamilyBatch, currentRecommendationEvidence, familyBoardIds, familyRosterMatches, guideFamilyMinGames, guideFamilyRows, recommendationTier, type GuideFamilyBatch, type GuideFamilySmallSample, type GuideFamilyStat } from "./guide-family-stats.ts";
import { fixedBoardPlacementDetail, isApprovedSystemSample, isLevelScopedPlacement, placementEvidenceKind, type PlacementBatch, type PlacementRating } from "./guide-placement.ts";
import { boardLevel, guideBoardName, guideMainLevel, guideMainTeam, isGuideSetupStage, primaryFirst } from "./guide-reading.ts";
import { heroAugmentForGuide, heroAugmentCategory } from "./hero-augments.ts";
import { authoredDirectoryRoutes, isArchivedRerollBoard, rerollEntryTeamId } from "./reroll-stages.ts";
import { boardPopulation } from "./team.ts";
import type { Team } from "./types";
import { isLiveLaunchTransition } from "./version-updates.ts";

type SystemCoreSample = Pick<PlacementRating, "games" | "mean" | "winRate" | "topFourRate" | "url" |
  "conditions" | "systemSample" | "sampleScope" | "patch" | "window" | "build" | "sourcePeriod" |
  "queryParts" | "detailOnly" | "promotionCore" | "referencesAugment">;
type ApprovedSystemCore = {
  cohort: string;
  sample: SystemCoreSample & { mean: number; winRate: number; topFourRate: number };
};
export type GuideSystem = {
  sectionId: string; teamId: string; boardIds: string[]; title: string; level?: number; stat?: GuideFamilyStat;
  folded?: true;
  /** Bound evidence for a linked variant card only. Never used to rank or select a route. */
  variantCore?: SystemCoreSample;
  approvedCore?: ApprovedSystemCore; preferredCore?: SystemCoreSample & Pick<PlacementRating, "tone">; change?: string;
};
type Group = { anchor: Team; boards: Team[]; row?: GuideFamilyStat };
type Thresholds = Pick<PlacementBatch, "minGames" | "greenThrough" | "redFrom">;
type Phase = { team?: Team; label: string; text: string; detail?: string };
const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const plainMetaTftUnit = /^DA_[A-Za-z0-9]+-\d+$/;

function addedSeats(a: Team, b: Team) {
  const delta = boardPopulation(b) - boardPopulation(a);
  if (delta < 1 || delta > 2) return Infinity;
  const roster = b.pieces.map(piece => piece.unitId);
  for (const piece of a.pieces) {
    const index = roster.indexOf(piece.unitId);
    if (index < 0) return Infinity;
    roster.splice(index, 1);
  }
  return delta;
}

export function rankGuideSystems(systems: GuideSystem[]) {
  return [...systems].sort((a, b) => (a.stat?.mean ?? Infinity) - (b.stat?.mean ?? Infinity) ||
    (b.stat?.games ?? 0) - (a.stat?.games ?? 0));
}

export function approvedGuideSystemCore(sample: SystemCoreSample | undefined, teamId: string,
  currentBuild?: string): ApprovedSystemCore | undefined {
  if (!sample?.systemSample || sample.conditions?.teamId !== teamId || sample.conditions.kind !== "core" ||
      sample.conditions.population !== undefined || sample.conditions.augmentId || sample.conditions.trait ||
      Object.keys(sample.conditions.traits ?? {}).length || sample.sourcePeriod ||
      sample.detailOnly || sample.promotionCore || sample.referencesAugment || sample.queryParts?.length ||
      sample.conditions.units?.some(unit => unit.stars !== undefined || unit.items !== undefined ||
        unit.completedItems !== undefined || unit.itemIds?.length) ||
      (currentBuild && sample.build && sample.build !== currentBuild) || !URL.canParse(sample.url)) return;
  const { games, mean, winRate, topFourRate } = sample;
  if (mean === undefined || winRate === undefined || topFourRate === undefined ||
      recommendationTier({ games, mean, winRate }) === "review" || !Number.isFinite(winRate) ||
      !Number.isFinite(topFourRate) || winRate < 0 || winRate > topFourRate || topFourRate > 1) return;
  const url = new URL(sample.url);
  const params = url.searchParams;
  const units = params.getAll("unit");
  const required = ["tab", "set", "queue", "patch", "days"];
  const allowed = new Set([...required, "b_patch", "unit"]);
  // Only plain, all-level inclusion queries can compare their different authored core rosters.
  if (url.origin !== "https://www.metatft.com" || url.pathname !== "/explorer" || params.get("tab") !== "units" ||
      required.some(key => params.getAll(key).length !== 1 || !params.get(key)) || params.getAll("b_patch").length > 1 ||
      [...params.keys()].some(key => !allowed.has(key)) || !/^[1-9]\d*$/.test(params.get("days") ?? "") || !units.length ||
      new Set(units).size !== units.length || units.some(unit => !plainMetaTftUnit.test(unit))) return;
  params.delete("unit");
  params.sort();
  const cohort = JSON.stringify([currentBuild ?? sample.build, sample.patch, sample.window, params.toString(), units.length]);
  return { cohort, sample: { ...sample, mean, winRate, topFourRate } };
}

export function selectGuideSystem(
  systems: GuideSystem[], authored: { sectionId: string; teamId?: string; level?: number }, allowSibling = true,
) {
  const ranked = rankGuideSystems(systems);
  const entry = ranked.find(system => system.sectionId === authored.sectionId && authored.teamId &&
    system.boardIds.includes(authored.teamId));
  const eligible = ranked.filter(system => !system.folded && (allowSibling || system.sectionId === authored.sectionId) &&
    (authored.level === undefined || system.level === authored.level));
  let ordered = ranked;
  let recommended: GuideSystem | undefined;
  if (entry?.approvedCore && !entry.stat) {
    const cohort = entry.approvedCore.cohort;
    const comparable = eligible.filter((system): system is GuideSystem & { approvedCore: ApprovedSystemCore } =>
      !system.stat && system.approvedCore?.cohort === cohort);
    const rankedCore = [...comparable].sort((a, b) =>
      a.approvedCore.sample.mean - b.approvedCore.sample.mean ||
      b.approvedCore.sample.games - a.approvedCore.sample.games);
    if (rankedCore.length > 1) {
      recommended = rankedCore.find(system => recommendationTier(system.approvedCore.sample) === "recommended");
      const remaining = rankedCore.values();
      const compared = new Set<GuideSystem>(comparable);
      ordered = ranked.map(system => compared.has(system) ? remaining.next().value ?? system : system);
    }
  } else {
    recommended = eligible.find(system => recommendationTier(system.stat) === "recommended");
  }
  const first = recommended ?? entry;
  return {
    sectionId: recommended?.sectionId ?? authored.sectionId,
    teamId: recommended?.teamId ?? authored.teamId,
    systems: first ? [first, ...ordered.filter(system => system !== first)] : ordered,
  };
}

export function guideSystemDisplay(systems: GuideSystem[], sectionId: string, defaultTeamId?: string, showLocalBackups = false) {
  const main = systems.find(system => system.sectionId === sectionId &&
    defaultTeamId !== undefined && system.boardIds.includes(defaultTeamId));
  const visible = systems.filter(system => !system.folded || (showLocalBackups && system.sectionId === sectionId));
  const leading = main ? [main, ...visible.filter(system => system !== main)] : visible;
  const native = (system?: GuideSystem) => Boolean(system?.stat && !system.preferredCore);
  const nativeFirst = native(leading[0]);
  // Keep unlike evidence in distinct groups without moving the default route out of first place.
  return { main, ordered: [
    ...leading.filter(system => native(system) === nativeFirst),
    ...leading.filter(system => native(system) !== nativeFirst),
  ] };
}

type GuidePatch = NonNullable<Parameters<typeof currentRecommendationEvidence>[2]> & { launchTransition?: boolean };

export function currentLaunchGuideFamily(batch: GuideFamilyBatch, edition: string, patch?: GuidePatch) {
  return !!patch?.build && batch.build === patch.build && !batch.spansBuilds && currentFamilyBatch(batch, edition, patch);
}

export function guideSystems(section: Section, batch: GuideFamilyBatch, edition: string,
  patch: GuidePatch | undefined, minGames: number, reviewedRollingPatch?: string): GuideSystem[] {
  const launch = isLiveLaunchTransition(patch);
  const validBatch = launch ? currentLaunchGuideFamily(batch, edition, patch)
    : currentRecommendationEvidence(batch, edition, patch, reviewedRollingPatch);
  const teams = primaryFirst(sectionTeams(section).filter(board => !isArchivedRerollBoard(section, board.id)), section.primaryTeamId);
  const primary = teams[0];
  if (!primary) return [];
  const main = section.ownerPrimaryTeamId || guideMainLevel(section, teams) !== undefined ? guideMainTeam(section, teams) : undefined;
  const byId = new Map(teams.map(board => [board.id, board]));
  const hero = !!heroAugmentForGuide(section) || section.category === heroAugmentCategory;
  const directoryRoutes = authoredDirectoryRoutes(section);
  const sameGuide = (row: Pick<GuideFamilyStat, "sectionId" | "heroAugment" | "teamId">) =>
    validBatch && batch.seasonId === edition && row.sectionId === section.id && !!row.heroAugment === hero &&
    (!directoryRoutes.length || directoryRoutes.some(route => route.teamId === (row.teamId ?? primary.id)));
  const rows = batch.rows.filter(row => sameGuide(row) && recommendationTier(row) !== "review" && row.games >= minGames &&
    Number.isFinite(row.winRate) && Number.isFinite(row.topFourRate) && row.winRate >= 0 &&
    row.winRate <= row.topFourRate && row.topFourRate <= 1);
  const owners = new Map<string, Group>();
  const groups: Group[] = [];
  function add(group: Group, board: Team | undefined) {
    if (!board || owners.has(board.id)) return;
    group.boards.push(board);
    owners.set(board.id, group);
  }
  function create(anchor: Team, row?: GuideFamilyStat) {
    const group: Group = { anchor, boards: [], row };
    groups.push(group);
    add(group, anchor);
  }
  const authored = new Map(section.reroll?.stages.map(stage => [stage.teamId, stage]));
  const parents = new Map<string, string>();
  for (const board of teams) {
    const stage = authored.get(board.id);
    const parent = stage?.parentTeamId ?? primary.id;
    if (board.id !== parent && byId.has(parent) && (stage ? stage.boardRole !== "variant"
      : section.stageTeamIds?.includes(board.id) || board.boardRole === "stage")) parents.set(board.id, parent);
  }

  // Reserve independent cluster anchors before assigning their landing and shared boards.
  for (const row of rows) {
    const board = byId.get(row.teamId ?? primary.id);
    // Trend links can target a late upgrade without making it a separate guide route.
    if (row.trendOnly && board && parents.has(board.id)) continue;
    if (board && familyRosterMatches(row, board) && !owners.has(board.id)) create(board, row);
  }
  for (const group of groups) {
    for (const id of familyBoardIds(group.row!, group.anchor.id)) {
      const board = id && byId.get(id);
      if (board && familyRosterMatches(group.row!, board)) add(group, board);
    }
  }

  function attachStages() {
    let previous: number;
    do {
      previous = owners.size;
      const parentClaims = new Map<string, Set<Group>>();
      for (const [id, parent] of parents) {
        const group = owners.get(parent);
        if (group) {
          add(group, byId.get(id));
          continue;
        }
        // The native cluster may measure an upgrade of the authored entry board.
        const childGroup = owners.get(id);
        const stage = authored.get(id);
        if (!childGroup?.row || stage?.boardRole !== "stage" || stage.parentTeamId !== parent) continue;
        const claims = parentClaims.get(parent) ?? new Set<Group>();
        claims.add(childGroup);
        parentClaims.set(parent, claims);
      }
      for (const [parent, claims] of parentClaims) {
        const [group, other] = claims;
        if (group && !other) add(group, byId.get(parent));
      }
    } while (owners.size > previous);
  }
  attachStages();
  // Separate authored entrances take precedence over merely sharing units with another route.
  const routeAnchors = teams.filter(board => rerollEntryTeamId(section, board.id));
  if (routeAnchors.length > 1 || section.ownerPrimaryTeamId) {
    for (const board of routeAnchors) if (!owners.has(board.id)) create(board);
    attachStages();
  }
  // A count-only sample can identify its own board, but the authored route still owns its stages.
  for (const row of (batch.smallSamples ?? []).filter(sameGuide)) {
    const board = row.teamId && byId.get(row.teamId);
    if (board && !parents.has(board.id) && !owners.has(board.id)) create(board);
  }
  function assign(board: Team) {
    if (owners.has(board.id)) return;
    const matches = groups.map(group => ({ group, distance: Math.min(...group.boards.map(member =>
      Math.min(addedSeats(board, member), addedSeats(member, board)))) }))
      .filter(match => Number.isFinite(match.distance)).sort((a, b) => a.distance - b.distance);
    if (matches.length && matches[0].distance !== matches[1]?.distance) add(matches[0].group, board);
    else create(board);
  }
  assign(primary);
  attachStages();
  for (const board of [...teams].sort((a, b) => boardLevel(section, a) - boardLevel(section, b))) {
    if (parents.has(board.id)) continue;
    assign(board);
    attachStages();
  }
  for (const board of teams) assign(board);

  return rankGuideSystems(groups.map(({ anchor, boards, row }) => {
    const preferred = [main?.id, rerollEntryTeamId(section, anchor.id), rerollEntryTeamId(section, primary.id),
      row?.landingTeamId, primary.id, anchor.id];
    const entry = preferred.map(id => boards.find(board => board.id === id)).find(Boolean) ?? anchor;
    const name = guideBoardName(anchor);
    const branch = name.replace(/^[一二三四五六七八九十\d]+(?:级|人口)(?:上限|成型|稳血)?\s*(?:[·｜]\s*)?/, "");
    const stat = validBatch && !row?.trendOnly ? row : undefined;
    const title = directoryRoutes.find(route => route.teamId === anchor.id || route.teamId === entry.id)?.directoryTitle ??
      (stat?.name || branch || (anchor.id === primary.id ? section.title : name));
    return { sectionId: section.id, teamId: entry.id, level: boardLevel(section, entry), boardIds: boards.map(board => board.id),
      title, ...(stat && { stat }),
      ...(authored.get(entry.id)?.folded && section.ownerPrimaryTeamId !== entry.id && { folded: true as const }) };
  }));
}

export type GuideArchivePlacement<Core> = { family: GuideFamilySmallSample; core?: never } | { core: Core; family?: never };

export function guideStageEvidenceOnly(section: Section, teamId: string) {
  return section.webStageStats?.[teamId] !== undefined ||
    !!section.reroll?.stages.some(stage => stage.teamId === teamId && stage.ownEvidenceOnly);
}

export function guideArchivePlacements<Core extends Pick<PlacementRating, "games">>(
  section: Section, boards: Team[], batch: GuideFamilyBatch, edition: string,
  patch: GuidePatch, { rankable, cores, reviewedRollingPatch }: {
    rankable: boolean; cores: ReadonlyMap<string, Core>; reviewedRollingPatch?: string;
  }) {
  const ratings = new Map<string, GuideArchivePlacement<Core>>();
  for (const [id, core] of cores) ratings.set(id, { core });
  if (!rankable || !currentRecommendationEvidence(batch, edition, patch, reviewedRollingPatch)) return ratings;

  const isolated = new Set(batch.isolatedBindings?.map(row => String(row.clusterId)));
  const available = (row: GuideFamilySmallSample) =>
    row.sectionId === section.id && !row.heroAugment && !isolated.has(String(row.clusterId));
  const current = { ...batch, rows: batch.rows.filter(available), smallSamples: batch.smallSamples?.filter(available) };
  if (!current.rows.length && !current.smallSamples?.length) return ratings;
  // Count-only rows have only verified their own board.
  for (const { stat, team } of guideFamilyRows(current, edition, section.id, boards, { includeSmallSamples: true })) {
    if (stat.games < guideFamilyMinGames && !guideStageEvidenceOnly(section, team.id) &&
        !isApprovedSystemSample(cores.get(team.id))) ratings.set(team.id, { family: { ...stat, mean: null } });
  }
  const byId = new Map(boards.map(board => [board.id, board]));
  for (const { stat, boardIds } of guideSystems(section, current, edition, patch, guideFamilyMinGames, reviewedRollingPatch)) {
    if (!stat) continue;
    for (const id of boardIds) {
      const board = byId.get(id);
      if (board && !guideStageEvidenceOnly(section, id) && familyRosterMatches(stat, board) &&
          !isApprovedSystemSample(cores.get(id))) ratings.set(id, { family: stat });
    }
  }
  return ratings;
}

export function guideSystemDisplayBoards(section: Section, boards: Team[], current: Team) {
  const byId = new Map(boards.map(board => [board.id, board]));
  const equivalents = new Map(section.reroll?.stages.flatMap(stage =>
    stage.boardRole !== "variant" && stage.equivalentStageId && byId.has(stage.equivalentStageId)
      ? [[stage.teamId, stage.equivalentStageId] as const] : []));
  const variantParents = new Map(section.reroll?.stages.flatMap(stage => {
    const parent = stage.parentTeamId && byId.get(stage.parentTeamId);
    return stage.boardRole === "stage" && parent && parent.boardRole === "variant" && byId.has(stage.teamId)
      ? [[stage.teamId, parent] as const] : [];
  }));
  const currentRoute = variantParents.get(current.id)?.id ?? current.id;
  // An existing legacy link still shows that board in place of its canonical stage.
  const replaced = equivalents.get(current.id);
  return boards.filter(board => {
    if (board.id === current.id) return true;
    // A folded level can still belong to the active system for stats and direct links.
    if (board.id !== section.ownerPrimaryTeamId && section.reroll?.stages.some(stage => stage.teamId === board.id && stage.folded)) return false;
    if (board.id === replaced || equivalents.has(board.id)) return false;
    const parent = variantParents.get(board.id);
    return !parent || parent.id === currentRoute || boardLevel(section, board) <= boardLevel(section, parent);
  });
}

export function guideSameLevelSwaps(section: Section, boards: Team[]) {
  const byId = new Map(boards.map(board => [board.id, board]));
  return (section.reroll?.stages ?? []).flatMap(stage => {
    if (stage.boardRole !== "stage" || !stage.parentTeamId) return [];
    const board = byId.get(stage.teamId);
    const parent = byId.get(stage.parentTeamId);
    return board && parent && board !== parent && boardLevel(section, board) === boardLevel(section, parent) ? [{ board, parent }] : [];
  });
}

export function guideBoardSwaps(section: Section, boards: Team[], includeSubstitutions = true) {
  const sameLevelSwaps = guideSameLevelSwaps(section, boards);
  const substitutes = includeSubstitutions ? guideSubstitutions(section, boards) : undefined;
  const swapIds = new Set(sameLevelSwaps.map(({ board }) => board.id));
  for (const board of substitutes?.alternatives ?? []) swapIds.add(board.id);
  return { sameLevelSwaps, substitutes, swapIds };
}

export function guideSystemPhases(boards: Team[], entry: Team, current: Team, authored: Phase[], section?: Section) {
  const population = (board: Team) => boardLevel(section, board);
  const ids = new Set(boards.map(board => board.id));
  const linked = authored.filter(step => step.team);
  const useAdvice = !linked.length || linked.some(step => ids.has(step.team!.id));
  const phases = authored.filter(step => step.team ? ids.has(step.team.id) : useAdvice);
  if (boards.length < 2 && !phases.some(step => !step.team)) return [];
  const levels = [...new Set(boards.map(population))].sort((a, b) => a - b);
  const comparisonFloor = levels.at(-2) ?? levels[0];
  const steps = levels.flatMap(level => {
    const atLevel = boards.filter(board => population(board) === level);
    const setup = atLevel.filter(isGuideSetupStage);
    const options = atLevel.filter(board => !isGuideSetupStage(board));
    const preferred = [current, ...phases.flatMap(step => step.team ?? []), entry]
      .find(board => !isGuideSetupStage(board) && population(board) === level) ?? options[0];
    // Lower stages can include several authored openers. The final two levels offer choices below the board.
    const visible = !preferred ? [] : level < comparisonFloor ? primaryFirst(options, preferred.id) : [preferred];
    return [...setup, ...visible].map(board => phases.find(step => step.team?.id === board.id) ?? { team: board, label: guideBoardName(board), text: "" });
  });
  // Keep authored advice-only steps in their relative position before the following board.
  for (const [i, step] of phases.entries()) {
    if (step.team) continue;
    const next = phases.slice(i + 1).find(option => option.team)?.team;
    const index = next && steps.findIndex(option => option.team && population(option.team) === population(next));
    steps.splice(index === undefined || index < 0 ? steps.length : index, 0, step);
  }
  return steps;
}

export function systemMeanTone(mean: number | undefined) {
  return mean === undefined ? "limited" : mean < 4 ? "strong" : mean > 4.5 ? "weak" : "middle";
}

export function guideSystemSample(stat: Pick<PlacementRating, "mean" | "topFourRate" | "games"> | undefined) {
  if (!stat || stat.mean === undefined) return { mean: "—", tone: "limited", sample: "暂无体系数据" };
  const topFour = stat.topFourRate === undefined ? [] : [`前四 ${percent.format(stat.topFourRate)}`];
  return { mean: stat.mean.toFixed(2), tone: systemMeanTone(stat.mean),
    sample: [...topFour, `${formatGameCount(stat.games)}场`].join(" · ") };
}

function boardSample(rating: PlacementRating | undefined) {
  if (!rating) return;
  const kind = placementEvidenceKind(rating);
  if (kind === "fixed") return fixedBoardPlacementDetail(rating);
  if ((rating.promotionCore && rating.detailOnly && kind === "core" && rating.conditions?.population !== undefined) ||
      (kind === "augment" && rating.conditions?.kind !== "core")) {
    return rating.games > 50 ? fixedBoardPlacementDetail(rating) : { ...rating, mean: undefined };
  }
}

export function guideHeaderCoreSample(
  boards: Team[],
  rateCore: (board: Team) => PlacementRating | undefined,
  minGames: number,
): PlacementRating | undefined {
  for (const board of boards) {
    const sample = rateCore(board);
    if (!sample || sample.sourcePeriod || sample.promotionCore || sample.detailOnly || sample.games < minGames ||
        sample.mean === undefined || isLevelScopedPlacement(sample)) continue;
    const kind = placementEvidenceKind(sample);
    if (kind === "core" || kind === "lineup") return sample;
  }
  return undefined;
}

type PromotionThresholds = Thresholds & Pick<PlacementBatch, "build">;

function promotionCohort(sample: PlacementRating, batch: PromotionThresholds) {
  if (sample.sourcePeriod || sample.queryParts?.length || sample.games < batch.minGames || sample.mean === undefined ||
      (sample.build && batch.build && sample.build !== batch.build) ||
      !Number.isFinite(sample.mean) || sample.mean < 1 || sample.mean > 8 || !URL.canParse(sample.url)) return;
  const kind = placementEvidenceKind(sample);
  const url = new URL(sample.url);
  // A fixed roster is the variable under comparison. Star and equipment qualifiers still affect the cohort.
  const filters = [...url.searchParams].filter(([name, value]) =>
    kind !== "fixed" || name !== "unit" || !plainMetaTftUnit.test(value));
  const conditions = sample.conditions;
  const units = (conditions?.units ?? []).map(unit => [
    unit.unitId, unit.stars, unit.items, unit.completedItems, [...(unit.itemIds ?? [])].sort(),
  ]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return JSON.stringify([
    kind, url.origin, url.pathname, filters.sort(), sample.patch, sample.build ?? batch.build, sample.window, sample.windowHours,
    conditions?.population ?? sample.population, conditions?.augmentId, sample.referencesAugment,
    sample.augmentBuild?.kind, conditions?.trait?.id, conditions?.trait?.level,
    Object.entries(conditions?.traits ?? {}).sort(), [...(conditions?.coreRoster ?? [])].sort(), units,
  ]);
}

export function guidePromotionRows(
  boards: Team[],
  rate: (board: Team) => PlacementRating | (PlacementRating | undefined)[] | undefined,
  batch: PromotionThresholds,
  { section, sameLevelBoardIds, swapsOnly = false }: {
    section?: Section; sameLevelBoardIds?: ReadonlySet<string>; swapsOnly?: boolean;
  } = {},
) {
  const population = (board: Team) => boardLevel(section, board);
  const finishes = boards.filter(board => !isGuideSetupStage(board));
  const levels = [...new Set(finishes.map(population))].sort((a, b) => b - a).slice(0, 2);
  const compared = finishes.filter(board => sameLevelBoardIds?.has(board.id) ||
    (!swapsOnly && levels.includes(population(board))));
  if (compared.length < 2) return [];
  return [...new Set(compared.map(population))].sort((a, b) => b - a).flatMap(level => {
    const options = compared.filter(board => population(board) === level).map(board => {
      const supplied = rate(board);
      const candidates = (Array.isArray(supplied) ? supplied : [supplied]).flatMap(rating => {
        const sample = boardSample(rating);
        return sample ? [{ sample, cohort: promotionCohort(sample, batch) }] : [];
      });
      return { board, candidates };
    });
    const eligible = options.filter(({ candidates }) => candidates.some(candidate => candidate.cohort !== undefined));
    const common = eligible.length > 1 ? eligible[0].candidates.find(({ cohort }) => cohort !== undefined &&
      eligible.every(({ candidates }) => candidates.some(candidate => candidate.cohort === cohort)))?.cohort : undefined;
    const selections = options.map(({ board, candidates }) => {
      const aligned = common === undefined ? undefined : candidates.find(candidate => candidate.cohort === common)?.sample;
      const current = candidates.filter(({ sample }) => !sample.sourcePeriod);
      const sample = aligned ?? current.find(({ sample }) => sample.games > 0)?.sample ?? current[0]?.sample ?? candidates[0]?.sample;
      return { board, sample, sortMean: aligned?.mean ?? Infinity, sortGames: aligned?.games ?? 0 };
    });
    if (common) selections.sort((a, b) => a.sortMean - b.sortMean || b.sortGames - a.sortGames);
    const mixed = !common && selections.filter(({ sample }) => sample?.mean !== undefined).length > 1;

    return selections.map(({ board, sample }) => {
      const stop = level < levels[0];
      const mean = sample?.mean;
      const small = !!sample && sample.games > 0 && sample.games < batch.minGames;
      const topFour = sample && mean !== undefined && sample.topFourRate !== undefined && !sample.referencesAugment;
      const details = sample ? [topFour && `前四 ${percent.format(sample.topFourRate!)}`, `${formatGameCount(sample.games)}场`, small && "少量样本"]
        .filter(Boolean).join(" · ") : "暂无数据";
      const sampleType = sample?.referencesAugment ? "同装" : sample?.conditions?.augmentId ? "实选强化" : undefined;
      const basis = sample?.referencesAugment ? "同装样本" : sample?.promotionCore ? "核心分层" : "固定结算";
      const scope = [sample?.sourcePeriod && "历史", sampleType ?? (sample && mixed ? basis : undefined)].filter(Boolean).join(" · ") || undefined;
      return { board, level, stop, label: `${level}级结算`,
        stat: { mean: mean?.toFixed(2) ?? "—", tone: stop || small ? "limited" : systemMeanTone(mean), sample: details },
        mean, games: sample?.games, sampleUrl: sample?.url,
        source: sample && [basis, sample.patch, sample.window, sample.sampleScope].filter(Boolean).join(" · "),
        scope, basis: sample && basis,
        note: sample?.sampleNote, mixed };
    });
  });
}
