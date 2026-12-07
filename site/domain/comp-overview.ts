import type { Section } from "./document";
import type { Season, Team, Unit } from "./types";
import type { PatchRecommendationBatch } from "./patch-recommendations";
import type { PlacementRating } from "./guide-placement";
import { currentRecommendationEvidence, familyMetricValue, formatRecommendationMean, guideFamilyRows, recommendationGroup, recommendationRouteClaims, recommendationTier, type GuideFamilyBatch } from "./guide-family-stats.ts";
import { sectionTeams } from "./document-flow.ts";
import { boardLevel, guideBoardName, guideFacets, guideLink, guidePlaystyle, guideRollLevel, guideStrategyLabel, guideTitleWithoutPlaystyle, primaryFirst, readingNotes } from "./guide-reading.ts";
import { authoredDirectoryRoute, isArchivedRerollBoard } from "./reroll-stages.ts";
import { currentLaunchGuideFamily } from "./guide-variant-strip.ts";
import { heroAugmentCategory } from "./hero-augments.ts";
import { displayGuideName } from "./trait-names.mjs";
import { isLiveLaunchTransition } from "./version-updates.ts";

export const compTiers = [
  { id: "t0", label: "T0", description: "版本答案" },
  { id: "t1", label: "T1", description: "主力上分" },
  { id: "t2", label: "T2", description: "看牌 / 转职" },
  { id: "trap", label: "陷阱", description: "高均名避雷" },
] as const;

export const overviewHeroGroup = { id: "hero-augment", label: "英雄强化", description: undefined } as const;
export const overviewGroups = [...compTiers, overviewHeroGroup] as const;

export type CompTier = typeof compTiers[number]["id"];
export type OverviewGroup = typeof overviewGroups[number]["id"];
type Portrait = { name: string; src: string; fallback?: string };
export type OverviewComp = {
  id: string; teamId: string; name: string; tier: OverviewGroup; guide: string; playstyle: "低费慢搜" | "84" | "95";
  primary?: Portrait; secondary?: Portrait; rating?: string; style?: string; coreWindow?: string;
  mean: number; appearances: number | null; winRate: number; topFourRate: number; games: number;
};
export type CompOverview = { comps: OverviewComp[]; days: number; updatedAt?: string };
type OverviewCore = Pick<PlacementRating, "conditions" | "systemSample" | "games" | "mean" | "topFourRate" | "winRate" |
  "window" | "sourcePeriod" | "detailOnly" | "referencesAugment">;
type OverviewPatch = NonNullable<Parameters<typeof currentRecommendationEvidence>[2]> & { launchTransition?: boolean };

export function overviewTier(mean: number, winRate: number): CompTier {
  if (mean >= 4.60) return "trap";
  if (mean <= 4.10 && winRate >= 0.13) return "t0";
  return mean <= 4.28 ? "t1" : "t2";
}

export function overviewMeanLabel(comp: Pick<OverviewComp, "mean" | "tier">) {
  let label = formatRecommendationMean(comp.mean);
  const cutoff = comp.tier === "t1" ? 4.10 : comp.tier === "t2" ? 4.28 : undefined;
  if (comp.tier === "t2" && Number(label) === 4.60) {
    for (let digits = 3; Number(label) === 4.60 && digits < 16; digits++) label = comp.mean.toFixed(digits);
  } else if (cutoff !== undefined && comp.mean > cutoff && Number(label) === cutoff) {
    for (let digits = 3; Number(label) === cutoff && digits < 16; digits++) label = comp.mean.toFixed(digits);
  }
  return label;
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
    return src ? { name: unit?.name ?? id, src, fallback: src !== image ? image : undefined } : undefined;
  });
}

function carryIds(sampleIds: string[], section: Section, team: Team, data: Season) {
  const roster = new Set(team.pieces.map(piece => piece.unitId));
  const authored = readingNotes(section, team, data).roles
    .filter(role => /^(主C|主输出|副C|物理输出|后期输出)$/.test(role.label))
    .flatMap(role => role.units).filter(id => roster.has(id));
  return [...sampleIds, ...authored];
}

function heroAugmentBoard(section: Section, team: Team) {
  return section.category === heroAugmentCategory || team.category === heroAugmentCategory ||
    team.category === overviewHeroGroup.label || ("special" in team && team.special === overviewHeroGroup.label);
}

function overviewStyles(section: Section, team: Team, primary: Team, data: Season): Pick<OverviewComp, "style" | "playstyle"> {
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
): CompOverview {
  const model: CompOverview = { comps: [], days: batch.days };
  if (!patch) return model;
  const current = isLiveLaunchTransition(patch) ? currentLaunchGuideFamily(batch, season.id, patch) :
    currentRecommendationEvidence(batch, season.id, patch, recommendations?.reviewedRollingPatch);
  const ratings = new Map(recommendations?.entries.map(entry => [entry.sectionId + ":" + entry.teamId, entry.tier]));
  const isolated = new Set(batch.isolatedBindings?.map(row => String(row.clusterId)));
  const claims = recommendationRouteClaims();
  const guides = sections.map(section => {
    const teams = primaryFirst(sectionTeams(section).filter(team => !isArchivedRerollBoard(section, team.id)), section.primaryTeamId);
    const data = section.gameData ?? season;
    return { section, teams, data };
  });
  for (const { section, teams, data } of current ? guides : []) {
    for (const { stat, team, boards } of guideFamilyRows(batch, data.id, section.id, teams)) {
      const id = String(stat.clusterId);
      const pickRate = familyMetricValue(stat, "pickRate", batch.totalFinishes);
      const winRate = familyMetricValue(stat, "winRate");
      const topFourRate = familyMetricValue(stat, "topFourRate");
      if (isolated.has(id) || pickRate === null || winRate === null || topFourRate === null || winRate > topFourRate) continue;
      const landing = boards[0] ?? team;
      if (claims.has([landing.id], [id])) continue;
      const [primary, secondary] = portraits(carryIds(stat.carryIds, section, landing, data), data.units, hasAsset);
      const hero = stat.heroAugment || heroAugmentBoard(section, team) || heroAugmentBoard(section, landing);
      const { style, playstyle } = overviewStyles(section, landing, teams[0] ?? landing, data);
      model.comps.push({
        id, teamId: landing.id, name: displayGuideName(stat.name), tier: hero ? overviewHeroGroup.id : overviewTier(stat.mean, winRate),
        guide: guideLink(section, landing.id), primary, secondary,
        rating: ratings.get(section.id + ":" + landing.id) ?? ratings.get(section.id + ":" + team.id),
        style: hero ? overviewHeroGroup.label : style, playstyle,
        mean: stat.mean, appearances: pickRate * 8, winRate, topFourRate, games: stat.games,
      });
      claims.add(boards.map(board => board.id), [id]);
    }
  }
  if (systemCoresFor) for (const { section, teams, data } of guides) {
    const coresByBoard = systemCoresFor(section, teams);
    for (const team of teams) {
      const core = coresByBoard.get(team.id);
      if (!core?.systemSample || core.conditions?.teamId !== team.id || core.conditions.kind !== "core" ||
        core.conditions.population !== undefined || core.sourcePeriod || core.detailOnly || core.referencesAugment ||
        team.publishedRosterNeedsReview) continue;
      const { games, mean, winRate, topFourRate } = core;
      if (mean === undefined || recommendationTier({ games, mean }) === "review" ||
        winRate === undefined || topFourRate === undefined || !Number.isFinite(winRate) ||
        !Number.isFinite(topFourRate) || winRate < 0 || winRate > topFourRate || topFourRate > 1) continue;
      const boardIds = [...coresByBoard].filter(([, sample]) => sample.conditions?.teamId === team.id).map(([id]) => id);
      if (claims.has(boardIds, [team.id])) continue;
      const { playstyle, style } = overviewStyles(section, team, teams[0] ?? team, data);
      const hero = heroAugmentBoard(section, team);
      const name = authoredDirectoryRoute(section, team.id)?.directoryTitle ??
        (team.id === teams[0]?.id ? section.title : guideBoardName(team));
      const [primary, secondary] = portraits(carryIds([], section, team, data), data.units, hasAsset);
      model.comps.push({
        id: "core:" + team.id, teamId: team.id, name: guideTitleWithoutPlaystyle(displayGuideName(name), guidePlaystyle(section, team)),
        tier: hero ? overviewHeroGroup.id : overviewTier(mean, winRate), guide: guideLink(section, team.id), primary, secondary,
        rating: ratings.get(section.id + ":" + team.id),
        style: hero ? overviewHeroGroup.label : style, playstyle,
        coreWindow: core.window, mean, winRate, topFourRate, games, appearances: null,
      });
      claims.add(boardIds, [team.id]);
    }
  }
  model.comps.sort((a, b) => a.mean - b.mean || b.games - a.games || a.id.localeCompare(b.id));
  if (current) model.updatedAt = batch.updatedAt ?? undefined;
  return model;
}

export function overviewMedian(values: number[]) {
  if (!values.length) return 0;
  const ordered = [...values].sort((a, b) => a - b);
  const lower = Math.floor((ordered.length - 1) / 2);
  return (ordered[lower] + ordered[Math.ceil((ordered.length - 1) / 2)]) / 2;
}

type Bubble = { id: string; x: number; y: number; radius: number };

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

export function placeOverviewLabels(bubbles: LabelledBubble[], width: number, height: number) {
  const labels: (LabelRect & { id: string; name: string })[] = [];
  const ordered = [...bubbles].sort((a, b) =>
    Number(b.tier === "t0") - Number(a.tier === "t0") || b.appearances - a.appearances || a.id.localeCompare(b.id));
  const limit = Math.max(5, ordered.filter(bubble => bubble.tier === "t0").length);
  const boxes = bubbles.map(({ x, y, radius }) => ({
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

export function placeOverviewBubbles(bubbles: Bubble[], width: number, height: number, maxShift: number) {
  const placed: (Bubble & { anchorX: number; anchorY: number })[] = [];
  for (const bubble of bubbles) {
    const { x: anchorX, y: anchorY, radius } = bubble;
    let best = { x: anchorX, y: anchorY, penalty: Infinity };
    // Search outward from the measured coordinate. Leaders preserve the true coordinate after displacement.
    for (let distance = 0; distance <= maxShift; distance += 4) {
      const steps = distance ? 16 : 1;
      for (let step = 0; step < steps; step++) {
        const angle = step * 2 * Math.PI / steps;
        const x = anchorX + distance * Math.cos(angle);
        const y = anchorY + distance * Math.sin(angle);
        if (x < radius + 2 || x > width - radius - 2 || y < radius + 2 || y > height - radius - 2) continue;
        const penalty = placed.reduce((sum, other) =>
          sum + Math.max(0, radius + other.radius + 3 - Math.hypot(x - other.x, y - other.y)) ** 2, 0);
        if (penalty < best.penalty) best = { x, y, penalty };
        if (penalty === 0) break;
      }
      if (best.penalty === 0) break;
    }
    placed.push({ id: bubble.id, x: best.x, y: best.y, radius, anchorX, anchorY });
  }
  return placed;
}
