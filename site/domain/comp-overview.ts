import type { Section } from "./document";
import type { CompRise } from "./comp-trends";
import type { Item, Season, Team, Unit } from "./types";
import type { PatchRecommendationBatch } from "./patch-recommendations";
import { isApprovedSystemSample, type GuideFeature, type GuideFeatureSystem, type PlacementRating } from "./guide-placement.ts";
import { currentFamilyConditionStats, currentRecommendationEvidence, familyMetricValue, familyPickRate, guideFamilyRows, recommendationGroup, recommendationRouteClaims, recommendationTier, type GuideFamilyBatch } from "./guide-family-stats.ts";
import { sectionTeams } from "./document-flow.ts";
import { boardLevel, guideBoardName, guideFacets, guideLink, guidePlaystyle, guideRollLevel, guideStrategyLabel, guideTitleWithoutPlaystyle, primaryFirst, readingNotes } from "./guide-reading.ts";
import { authoredDirectoryRoute, isArchivedRerollBoard } from "./reroll-stages.ts";
import { currentLaunchGuideFamily } from "./guide-variant-strip.ts";
import { heroAugmentCategory } from "./hero-augments.ts";
import { displayGuideName } from "./trait-names.mjs";
import { isLiveLaunchTransition } from "./version-updates.ts";
import { compareUnranked, type unrankedTierGroup } from "./tier-placements.ts";

export const compTiers = [
  { id: "t0", label: "T0", description: "版本答案" },
  { id: "t1", label: "T1", description: "主力上分" },
  { id: "t2", label: "T2", description: "看牌 / 转职" },
  { id: "trap", label: "陷阱", description: "高均名避雷" },
] as const;

export const overviewHeroGroup = { id: "hero-augment", label: "英雄强化", description: undefined } as const;
export const overviewGroups = [...compTiers, overviewHeroGroup] as const;

const t0Share = 0.15;
const t0MinSlots = 3;
const t0MaxSlots = 6;
const meanFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });
const fallbackLines = { t0: 4.10, t1: 4.28, trap: 4.60, winRate: 0.13, fallback: true };
const minimumTierSamples = 8;
const overviewMinAppearances = 0.01;

export type CompTier = typeof compTiers[number]["id"];
export type OverviewGroup = typeof overviewGroups[number]["id"];
type Portrait = { name: string; src: string; cost?: number; fallback?: string };
type OverviewItemCondition = { item: Item; unitName: string; games: number; mean: number };
export type OverviewComp = {
  id: string; teamId: string; name: string; tier: OverviewGroup | typeof unrankedTierGroup.id; guide: string; playstyle: "低费慢搜" | "84" | "95";
  placementId?: string; placementAliases?: string[];
  primary?: Portrait; secondary?: Portrait; authoredCarry?: Portrait; rating?: string; style?: string; coreWindow?: string;
  features?: GuideFeature[];
  rise?: CompRise;
  itemConditions?: OverviewItemCondition[];
  mean: number; appearances: number | null; winRate: number; topFourRate: number; games: number;
  /** Listed only for the owner's unranked column: the guide has no usable sample in the current window. */
  noSample?: true;
  /** Guides without a tier sample: the scope of the unapproved core the guide page header shows instead. */
  unapprovedCore?: string;
};
export type OverviewUnapprovedCore = { games: number; mean: number; winRate: number; topFourRate: number; scope: string };
export type OverviewTiersByBoard = Partial<Record<string, OverviewGroup>>;
export type OverviewFeaturesByBoard = Partial<Record<string, GuideFeature[]>>;
export type CompOverview = {
  comps: OverviewComp[]; tierByBoard: OverviewTiersByBoard; featuresByBoard: OverviewFeaturesByBoard; days: number; updatedAt?: string;
  tierLines?: ReturnType<typeof overviewTierLines>;
  /** Guides that reached no tier, in a fixed order; the owner can drag them into a tier. */
  unranked?: OverviewComp[];
  /** Server-only board lists used to retag boards after owner placements; stripped before sending to the page. */
  boardsById?: Partial<Record<string, string[]>>;
};
type OverviewCandidate = Omit<OverviewComp, "tier"> & { hero: boolean; boardIds: string[]; sectionId: string };
type OverviewCore = Pick<PlacementRating, "conditions" | "systemSample" | "allowLowAppearance" | "games" | "mean" | "topFourRate" | "winRate" |
  "window" | "sourcePeriod" | "detailOnly" | "referencesAugment" | "totalFinishes">;
type OverviewPatch = NonNullable<Parameters<typeof currentRecommendationEvidence>[2]> & { launchTransition?: boolean };

export function overviewMeanLabel(comp: Pick<OverviewComp, "mean">) {
  return meanFormat.format(comp.mean);
}

const pickRateFormat = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });

/** Appearances count boards per eight-player lobby; the page shows the share of all finishes instead. */
export function overviewPickRateLabel(appearances: number) {
  return pickRateFormat.format(appearances / 8);
}

function quantile(sorted: number[], fraction: number) {
  const index = (sorted.length - 1) * fraction;
  const lower = Math.floor(index);
  return sorted[lower] + (sorted[Math.ceil(index)] - sorted[lower]) * (index - lower);
}

export function overviewTierLines(regular: readonly Pick<OverviewComp, "mean" | "winRate">[]) {
  if (regular.length < minimumTierSamples) return fallbackLines;
  const means = regular.map(comp => Number(overviewMeanLabel(comp))).sort((a, b) => a - b);
  const line = (fraction: number) => Number(overviewMeanLabel({ mean: quantile(means, fraction) }));
  const winRates = regular.map(comp => comp.winRate).sort((a, b) => a - b);
  return { t0: line(0.15), t1: line(0.30), trap: line(0.50), winRate: quantile(winRates, 0.50), fallback: false };
}

function rankOverviewComps(candidates: OverviewCandidate[], model: CompOverview) {
  const regular = candidates.filter(comp => !comp.hero).map(comp => ({ comp, mean: Number(overviewMeanLabel(comp)) }));
  const heroes = candidates.filter(comp => comp.hero);
  regular.sort((a, b) => a.mean - b.mean || b.comp.winRate - a.comp.winRate ||
    b.comp.games - a.comp.games || a.comp.id.localeCompare(b.comp.id));
  heroes.sort((a, b) => a.mean - b.mean || b.games - a.games || a.id.localeCompare(b.id));

  const lines = overviewTierLines(regular.map(({ comp }) => comp));
  model.tierLines = lines;
  let slots = Math.min(t0MaxSlots, Math.max(t0MinSlots, Math.round(regular.length * t0Share)));
  const add = ({ boardIds, hero: _hero, sectionId: _section, ...comp }: OverviewCandidate, tier: OverviewGroup) => {
    model.comps.push({ ...comp, tier });
    (model.boardsById ??= {})[comp.id] = boardIds;
    for (const boardId of boardIds) {
      model.tierByBoard[boardId] = tier;
      if (comp.features?.length) model.featuresByBoard[boardId] = comp.features;
    }
  };
  for (const { comp, mean } of regular) {
    let tier: CompTier = mean <= lines.t1 ? "t1" : mean >= lines.trap ? "trap" : "t2";
    if (slots > 0 && mean <= lines.t0 && comp.winRate >= lines.winRate) {
      tier = "t0";
      slots--;
    }
    add(comp, tier);
  }
  for (const hero of heroes) add(hero, overviewHeroGroup.id);
}

export function overviewGuideHref(guide: string, from: string) {
  const url = new URL(guide, "https://tft.local");
  url.searchParams.set("from", from);
  return url.pathname + url.search + url.hash;
}

function portraits(ids: string[], units: Unit[], hasAsset: (path: string) => boolean) {
  return [...new Set(ids)].slice(0, 2).map(id => {
    const unit = units.find(entry => entry.id === id);
    const compact = "/assets/unit-" + id + ".jpg";
    const image = unit?.image;
    const src = hasAsset(compact) ? compact : image;
    return src ? { name: unit?.name ?? id, src, cost: unit?.cost, fallback: src !== image ? image : undefined } : undefined;
  });
}

function overviewPortraits(sampleIds: string[], section: Section, team: Team, data: Season, hasAsset: (path: string) => boolean) {
  const roster = new Set(team.pieces.map(piece => piece.unitId));
  const roles = readingNotes(section, team, data).roles;
  const authored = roles
    .filter(role => /^(主C|主输出|副C|物理输出|后期输出)$/.test(role.label))
    .flatMap(role => role.units).filter(id => roster.has(id));
  const [primary, secondary] = portraits([...sampleIds, ...authored], data.units, hasAsset);
  const mainCarries = roles.filter(role => /^(主C|主输出)$/.test(role.label))
    .flatMap(role => role.units).filter(id => roster.has(id));
  // Some guides label two units as main carries. Keep the sampled carry when it is one of them.
  const mainCarry = sampleIds.find(id => mainCarries.includes(id)) ?? mainCarries[0];
  const [authoredCarry] = mainCarry ? portraits([mainCarry], data.units, hasAsset) : [];
  return { primary, secondary, authoredCarry: authoredCarry?.src === primary?.src ? undefined : authoredCarry };
}

export function overviewCostGroups(comps: readonly OverviewComp[]) {
  const groups = new Map<number, OverviewComp[]>();
  for (const comp of comps) {
    const cost = (comp.authoredCarry ?? comp.primary)?.cost ?? 0;
    const group = groups.get(cost) ?? [];
    group.push(comp);
    groups.set(cost, group);
  }
  return [...groups].sort(([a], [b]) => b - a).map(([cost, entries]) => ({
    id: "cost-" + cost, label: cost ? cost + " 费" : "其他", cost,
    comps: entries.sort((a, b) => Number(!!a.noSample) - Number(!!b.noSample) ||
      a.mean - b.mean || b.winRate - a.winRate || b.games - a.games),
  }));
}

function heroAugmentBoard(section: Section, team: Team) {
  return section.category === heroAugmentCategory || team.category === heroAugmentCategory ||
    team.category === overviewHeroGroup.label || ("special" in team && team.special === overviewHeroGroup.label);
}

export function overviewStyles(section: Section, team: Team, primary: Team, data: Season): Pick<OverviewComp, "style" | "playstyle"> {
  const explicit = guidePlaystyle(section, team) ?? guidePlaystyle(section);
  if (explicit) return { style: explicit, playstyle: explicit };
  const { style, costs } = guideFacets(section, team, data);
  const strategy = guideStrategyLabel(section, team, data, primary) ?? style;
  const rollLevel = guideRollLevel(section, team) ?? (team === primary ? undefined : guideRollLevel(section, primary));
  const group = recommendationGroup(strategy, costs, rollLevel);
  const level = boardLevel(section, primary);
  const playstyle = group === "fast8" ? "84" : group === "fast9" ? "95"
    : group === "reroll" || /慢[搜D]|赌|追[三3]/i.test(strategy) || (rollLevel !== undefined && rollLevel <= 7) || level < 8
      ? "低费慢搜" : level >= 9 ? "95" : "84";
  return { style: style || undefined, playstyle };
}

export function buildCompOverview(
  batch: GuideFamilyBatch, patch: OverviewPatch | undefined, season: Season,
  sections: Section[], recommendations: PatchRecommendationBatch | undefined, hasAsset: (path: string) => boolean,
  systemCoresFor?: (section: Section, teams: Team[]) => ReadonlyMap<string, OverviewCore>,
  featuresFor?: (system: GuideFeatureSystem, mean: number, edition: string) => GuideFeature[],
  unrankedSampleFor?: (section: Section, teams: Team[]) => OverviewUnapprovedCore | undefined,
  rises?: Partial<Record<string, CompRise>>,
): CompOverview {
  const model: CompOverview = { comps: [], tierByBoard: {}, featuresByBoard: {}, days: batch.days };
  if (!patch) return model;
  const candidates: OverviewCandidate[] = [];
  const appearanceExceptions = new Set<string>();
  const current = isLiveLaunchTransition(patch) ? currentLaunchGuideFamily(batch, season.id, patch) :
    currentRecommendationEvidence(batch, season.id, patch, recommendations?.reviewedRollingPatch);
  const ratings = new Map(recommendations?.entries.map(entry => [entry.sectionId + ":" + entry.teamId, entry.tier]));
  const isolated = new Set(batch.isolatedBindings?.map(row => String(row.clusterId)));
  const claims = recommendationRouteClaims();
  const guides = sections.map(section => {
    const teams = primaryFirst(sectionTeams(section)
      .filter(team => !team.guideOnly && !isArchivedRerollBoard(section, team.id)), section.primaryTeamId);
    const data = section.gameData ?? season;
    return { section, teams, data, coresByBoard: systemCoresFor?.(section, teams) };
  });
  for (const { section, teams, data, coresByBoard } of current ? guides : []) {
    for (const { stat, team, boards } of guideFamilyRows(batch, data.id, section.id, teams)) {
      const id = String(stat.clusterId);
      const landing = boards[0] ?? team;
      const hero = stat.heroAugment || heroAugmentBoard(section, team) || heroAugmentBoard(section, landing);
      const core = boards.map(board => coresByBoard?.get(board.id)).find(isApprovedSystemSample);
      const mean = core?.mean ?? stat.mean;
      const games = core?.games ?? stat.games;
      const pickRate = core ? familyPickRate(games, core.totalFinishes) : familyMetricValue(stat, "pickRate", batch.totalFinishes);
      const winRate = core?.winRate ?? familyMetricValue(stat, "winRate");
      const topFourRate = core?.topFourRate ?? familyMetricValue(stat, "topFourRate");
      if (isolated.has(id) || (!core && pickRate === null) || winRate === null || topFourRate === null || winRate > topFourRate) continue;
      const coreBoard = core?.conditions?.teamId;
      if (core?.allowLowAppearance) appearanceExceptions.add(id);
      const boardIds = [...new Set([team.id, ...boards.map(board => board.id), ...coreBoardIds(coresByBoard, coreBoard)])];
      if (claims.has(boardIds, [id])) continue;
      const { style, playstyle } = overviewStyles(section, landing, teams[0] ?? landing, data);
      const conditionStats = core ? undefined : currentFamilyConditionStats(batch, data.id, patch, section.id, id);
      const itemConditions = conditionStats?.items.flatMap(({ unitId, itemId, games, mean }) => {
        const item = season.items.find(entry => entry.id === itemId) ?? data.items.find(entry => entry.id === itemId);
        const unit = data.units.find(entry => entry.id === unitId);
        return item && unit ? [{ item, unitName: unit.name, games, mean }] : [];
      });
      candidates.push({
        id, teamId: landing.id, placementId: team.id, name: displayGuideName(stat.name), hero, boardIds, sectionId: section.id,
        features: featuresFor?.({ sectionId: section.id, teamId: coreBoard ?? team.id, clusterId: core ? undefined : id }, mean, data.id),
        ...(itemConditions?.length ? { itemConditions } : undefined),
        ...(!core && !hero && rises?.[id] ? { rise: rises[id] } : undefined),
        guide: guideLink(section, landing.id), ...overviewPortraits(stat.carryIds, section, landing, data, hasAsset),
        rating: ratings.get(section.id + ":" + landing.id) ?? ratings.get(section.id + ":" + team.id),
        style: hero ? overviewHeroGroup.label : style, playstyle,
        coreWindow: core?.window, mean, appearances: pickRate === null ? null : pickRate * 8, winRate, topFourRate, games,
      });
      claims.add(boardIds, [id]);
    }
  }
  for (const { section, teams, data, coresByBoard } of guides) {
    if (!coresByBoard?.size) continue;
    for (const team of teams) {
      const core = coresByBoard.get(team.id);
      if (!core?.systemSample || core.conditions?.teamId !== team.id || core.conditions.kind !== "core" ||
        core.conditions.population !== undefined || core.sourcePeriod || core.detailOnly || core.referencesAugment ||
        team.publishedRosterNeedsReview) continue;
      const { games, mean, winRate, topFourRate } = core;
      if (mean === undefined || recommendationTier({ games, mean }) === "review" ||
        winRate === undefined || topFourRate === undefined || !Number.isFinite(winRate) ||
        !Number.isFinite(topFourRate) || winRate < 0 || winRate > topFourRate || topFourRate > 1) continue;
      const boardIds = coreBoardIds(coresByBoard, team.id);
      if (claims.has(boardIds, [team.id])) continue;
      const { playstyle, style } = overviewStyles(section, team, teams[0] ?? team, data);
      const hero = heroAugmentBoard(section, team);
      const name = authoredDirectoryRoute(section, team.id)?.directoryTitle ??
        (team.id === teams[0]?.id ? section.title : guideBoardName(team));
      const pickRate = familyPickRate(games, core.totalFinishes);
      if (core.allowLowAppearance && isApprovedSystemSample(core)) appearanceExceptions.add("core:" + team.id);
      candidates.push({
        id: "core:" + team.id, teamId: team.id, placementId: team.id, name: guideTitleWithoutPlaystyle(displayGuideName(name), guidePlaystyle(section, team)),
        hero, boardIds, sectionId: section.id, guide: guideLink(section, team.id), ...overviewPortraits([], section, team, data, hasAsset),
        features: featuresFor?.({ sectionId: section.id, teamId: team.id }, mean, data.id),
        rating: ratings.get(section.id + ":" + team.id),
        style: hero ? overviewHeroGroup.label : style, playstyle,
        coreWindow: core.window, mean, winRate, topFourRate, games, appearances: pickRate === null ? null : pickRate * 8,
      });
      claims.add(boardIds, [team.id]);
    }
  }
  const primaryBySection = new Map(guides.map(({ section, teams }) => [section.id, teams[0]?.id]));
  const samplesBySection = new Map<string, number>();
  for (const { sectionId } of candidates) samplesBySection.set(sectionId, (samplesBySection.get(sectionId) ?? 0) + 1);
  for (const comp of candidates) {
    // An older editor used the displayed board, or the primary board in the unranked column.
    // The primary fallback is safe only when one system represents the guide.
    const aliases = new Set(comp.boardIds);
    const primary = primaryBySection.get(comp.sectionId);
    if (primary && samplesBySection.get(comp.sectionId) === 1) aliases.add(primary);
    aliases.delete(comp.placementId ?? comp.teamId);
    if (aliases.size) comp.placementAliases = [...aliases];
  }
  const shown = (comp: OverviewCandidate) => comp.appearances === null || comp.appearances >= overviewMinAppearances ||
    appearanceExceptions.has(comp.id);
  rankOverviewComps(candidates.filter(shown), model);
  addUnrankedGuides(model, guides, candidates.filter(comp => !shown(comp)), ratings, hasAsset, unrankedSampleFor);
  if (current) model.updatedAt = batch.updatedAt ?? undefined;
  return model;
}

function addUnrankedGuides(model: CompOverview, guides: { section: Section; teams: Team[]; data: Season }[],
  dropped: OverviewCandidate[], ratings: ReadonlyMap<string, string | undefined>, hasAsset: (path: string) => boolean,
  unrankedSampleFor?: (section: Section, teams: Team[]) => OverviewUnapprovedCore | undefined) {
  const listed = new Set(Object.keys(model.tierByBoard));
  const entries: OverviewComp[] = [];
  const boardsById = model.boardsById ??= {};
  for (const { section, teams, data } of guides) {
    const [primary] = teams;
    if (!primary || teams.some(team => listed.has(team.id))) continue;
    // A sample below the tier wall's appearance floor still gives this guide a real mean.
    const sample = dropped.filter(comp => comp.sectionId === section.id).sort((a, b) => b.games - a.games)[0];
    if (sample) {
      // Key the card by the guide's own board so a different representative sample after a refresh keeps the owner's placement.
      const { boardIds, hero: _hero, sectionId: _section, ...comp } = sample;
      entries.push({ ...comp, teamId: primary.id, tier: "unranked" });
      boardsById[comp.id] = [...new Set([...boardIds, ...teams.map(team => team.id)])];
      continue;
    }
    const { style, playstyle } = overviewStyles(section, primary, primary, data);
    const hero = heroAugmentBoard(section, primary);
    const name = authoredDirectoryRoute(section, primary.id)?.directoryTitle ?? section.title;
    const id = "guide:" + section.id;
    // Without a tier sample, the guide page's own unapproved core still tells the owner how the guide performs.
    const core = unrankedSampleFor?.(section, teams);
    entries.push({
      id, teamId: primary.id, name: guideTitleWithoutPlaystyle(displayGuideName(name), guidePlaystyle(section, primary)),
      tier: "unranked", guide: guideLink(section, primary.id), playstyle, style: hero ? overviewHeroGroup.label : style,
      ...overviewPortraits([], section, primary, data, hasAsset), rating: ratings.get(section.id + ":" + primary.id), appearances: null,
      ...(core ? {
        mean: core.mean, winRate: core.winRate, topFourRate: core.topFourRate, games: core.games, unapprovedCore: core.scope,
      } : { mean: 0, winRate: 0, topFourRate: 0, games: 0, noSample: true as const }),
    });
    boardsById[id] = teams.map(team => team.id);
  }
  model.unranked = entries.map((comp, index) => ({ comp, index })).sort(compareUnranked).map(({ comp }) => comp);
}

function coreBoardIds(cores: ReadonlyMap<string, OverviewCore> | undefined, teamId?: string) {
  return cores && teamId ? [...cores].filter(([, sample]) => sample.conditions?.teamId === teamId).map(([id]) => id) : [];
}

export function overviewMedian(values: number[]) {
  if (!values.length) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  const lower = Math.floor((ordered.length - 1) / 2);
  return (ordered[lower] + ordered[Math.ceil((ordered.length - 1) / 2)]) / 2;
}

type Bubble = { id: string; x: number; y: number; radius: number };

export function groupOverviewPoints<T extends Bubble>(points: readonly T[]): { anchor: T; members: T[] }[] {
  const groups: { anchor: T; members: T[] }[] = [];
  for (const point of points) {
    const group = groups.find(({ anchor }) => {
      const clearance = point.radius + anchor.radius + 3;
      return Math.abs(point.x - anchor.x) <= clearance && Math.abs(point.y - anchor.y) <= clearance;
    });
    if (group) group.members.push(point);
    else groups.push({ anchor: point, members: [] });
  }
  return groups;
}

export function overviewRepresentatives<T extends { appearances: number; winRate: number; games: number; id: string }>(
  comps: readonly T[], medianX: number, medianY: number,
): T[] {
  const counts = [0, 0, 0, 0];
  return [...comps].sort((a, b) => b.games - a.games || a.id.localeCompare(b.id)).filter(comp => {
    const quadrant = (comp.appearances >= medianX ? 1 : 0) + (comp.winRate >= medianY ? 0 : 2);
    if (counts[quadrant] >= 3) return false;
    counts[quadrant]++;
    return true;
  });
}

export function overviewAppearanceAxis(maximum: number) {
  const maximumAppearance = Math.max(0.1, maximum);
  const targetStep = maximumAppearance / 4;
  const magnitude = Math.floor(Math.log10(targetStep));
  const unit = 10 ** magnitude;
  const factor = [1, 2, 5, 10].find(value => targetStep <= value * unit) ?? 10;
  const step = factor * unit;
  const decimals = Math.max(2, -magnitude);
  const count = Math.ceil(Number((maximumAppearance / step).toFixed(10)));
  const ticks = Array.from({ length: count + 1 }, (_, index) => {
    const label = (index * step).toFixed(decimals);
    return { value: Number(label), label };
  });
  return { max: ticks[count].value, ticks };
}

type LabelRect = { left: number; top: number; width: number; height: number };
type LabelledBubble = Bubble & Pick<OverviewComp, "name" | "tier"> & { appearances: number };

function overlaps(a: LabelRect, b: LabelRect) {
  return a.left < b.left + b.width && a.left + a.width > b.left &&
    a.top < b.top + b.height && a.top + a.height > b.top;
}

export function placeOverviewLabels(bubbles: LabelledBubble[], width: number, height: number, occupied: readonly Bubble[] = bubbles) {
  const labels: (LabelRect & { id: string; name: string })[] = [];
  const ordered = [...bubbles].sort((a, b) =>
    Number(b.tier === "t0") - Number(a.tier === "t0") || b.appearances - a.appearances || a.id.localeCompare(b.id));
  const limit = Math.max(5, ordered.filter(bubble => bubble.tier === "t0").length);
  const boxes = occupied.map(({ x, y, radius }) => ({
    left: x - radius - 2, top: y - radius - 2, width: 2 * radius + 4, height: 2 * radius + 4,
  }));
  for (const { id, name, x, y, radius } of ordered) {
    if (labels.length >= limit) break;
    const labelWidth = name.length * 12 + 8;
    const labelHeight = 20;
    const gap = radius + 6;
    const above = { left: x - labelWidth / 2, top: y - gap - labelHeight };
    const below = { ...above, top: y + gap };
    const left = { left: x - gap - labelWidth, top: y - labelHeight / 2 };
    const right = { ...left, left: x + gap };
    const positions = x > width * 0.72 ? [left, above, below, right] : [above, right, left, below];
    for (const position of positions) {
      const rect = { ...position, width: labelWidth, height: labelHeight };
      if (rect.left < 4 || rect.left + rect.width > width - 4 ||
          rect.top < 4 || rect.top + rect.height > height - 4 ||
          boxes.some(box => overlaps(rect, box)) || labels.some(label => overlaps(rect, label))) continue;
      labels.push({ ...rect, id, name });
      break;
    }
  }
  return labels;
}
