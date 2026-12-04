import type { Section } from "./document";
import type { Season, Team, Unit } from "./types";
import type { PatchRecommendationBatch } from "./patch-recommendations";
import { currentFamilyBatch, familyMetricValue, guideFamilyRows, type GuideFamilyBatch } from "./guide-family-stats.ts";
import { sectionTeams } from "./document-flow.ts";
import { guideFacets, guideLink, guidePlaystyle, primaryFirst, readingNotes } from "./guide-reading.ts";
import { isArchivedRerollBoard } from "./reroll-stages.ts";
import { displayGuideName } from "./trait-names.mjs";

export const compTiers = [
  { id: "t0", label: "T0", description: "版本答案" },
  { id: "t1", label: "T1", description: "主力上分" },
  { id: "t2", label: "T2", description: "看牌 / 转职" },
  { id: "trap", label: "陷阱", description: "高均名避雷" },
] as const;

export type CompTier = typeof compTiers[number]["id"];
type Portrait = { name: string; src: string; fallback?: string };
export type OverviewComp = {
  id: string; name: string; tier: CompTier; guide: string;
  primary?: Portrait; secondary?: Portrait; rating?: string; style?: string;
  mean: number; appearances: number; winRate: number; topFourRate: number; games: number;
};
export type CompOverview = { comps: OverviewComp[]; days: number; updatedAt?: string };

export function overviewTier(mean: number, winRate: number): CompTier {
  if (mean >= 4.60) return "trap";
  if (mean <= 4.10 && winRate >= 0.15) return "t0";
  return mean <= 4.28 ? "t1" : "t2";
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

export function buildCompOverview(
  batch: GuideFamilyBatch, patch: Parameters<typeof currentFamilyBatch>[2], season: Season,
  sections: Section[], recommendations: PatchRecommendationBatch | undefined, hasAsset: (path: string) => boolean,
): CompOverview {
  const model: CompOverview = { comps: [], days: batch.days };
  if (!currentFamilyBatch(batch, season.id, patch)) return model;
  const ratings = new Map(recommendations?.entries.map(entry => [entry.sectionId + ":" + entry.teamId, entry.tier]));
  const seen = new Set<string>();
  for (const section of sections) {
    const teams = primaryFirst(sectionTeams(section).filter(team => !isArchivedRerollBoard(section, team.id)), section.primaryTeamId);
    const data = section.gameData ?? season;
    for (const { stat, team, boards } of guideFamilyRows(batch, data.id, section.id, teams)) {
      const id = String(stat.clusterId);
      const pickRate = familyMetricValue(stat, "pickRate", batch.totalFinishes);
      const winRate = familyMetricValue(stat, "winRate");
      const topFourRate = familyMetricValue(stat, "topFourRate");
      if (seen.has(id) || pickRate === null || winRate === null || topFourRate === null || winRate > topFourRate) continue;
      const landing = boards[0] ?? team;
      const [primary, secondary] = portraits(carryIds(stat.carryIds, section, landing, data), data.units, hasAsset);
      const style = stat.heroAugment ? "英雄强化" : (guidePlaystyle(section, landing) || guideFacets(section, landing, data).style || undefined);
      model.comps.push({
        id, name: displayGuideName(stat.name), tier: overviewTier(stat.mean, winRate),
        guide: guideLink(section, landing.id), primary, secondary,
        rating: ratings.get(section.id + ":" + landing.id) ?? ratings.get(section.id + ":" + team.id), style,
        mean: stat.mean, appearances: pickRate * 8, winRate, topFourRate, games: stat.games,
      });
      seen.add(id);
    }
  }
  model.comps.sort((a, b) => a.mean - b.mean || b.games - a.games || a.id.localeCompare(b.id));
  model.updatedAt = batch.updatedAt ?? undefined;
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
type LabelledBubble = Bubble & Pick<OverviewComp, "name" | "tier" | "appearances">;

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
