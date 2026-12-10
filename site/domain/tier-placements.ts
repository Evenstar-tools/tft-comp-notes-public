import type { OverviewComp, OverviewTiersByBoard } from "./comp-overview.ts";

// Keep in sync with overviewGroups in comp-overview.ts; this module stays light so the owner schema can import it.
export const tierPlacementGroups = ["t0", "t1", "t2", "trap", "hero-augment", "unranked"] as const;
export type TierPlacementGroup = typeof tierPlacementGroups[number];
export type TierPlacement = { tier: TierPlacementGroup; position?: number };
export type TierPlacements = Record<string, TierPlacement>;
export const unrankedTierGroup = { id: "unranked", label: "未上榜", description: "拖入上方梯队" } as const;
export const tierPlacementLabels: Record<TierPlacementGroup, string> = {
  t0: "T0", t1: "T1", t2: "T2", trap: "陷阱", "hero-augment": "英雄强化", unranked: unrankedTierGroup.label,
};

export function tierPlacementText(placement?: TierPlacement) {
  if (!placement) return "恢复自动分档";
  if (placement.tier === "unranked") return "移出梯队";
  return tierPlacementLabels[placement.tier] + (placement.position ? " 第 " + placement.position + " 位" : "");
}

type Placed = { comps: OverviewComp[]; unranked: OverviewComp[] };
type Indexed = { comp: OverviewComp; index: number };

export function overviewPlacementKeys(comp: OverviewComp) {
  return [comp.placementId ?? comp.teamId, ...comp.placementAliases ?? []];
}

export function overviewPlacement(comp: OverviewComp, placements?: TierPlacements) {
  if (!placements) return;
  for (const key of overviewPlacementKeys(comp)) {
    const placement = Object.hasOwn(placements, key) ? placements[key] : undefined;
    if (placement && tierPlacementGroups.includes(placement.tier)) return placement;
  }
}

function writePlacement(placements: TierPlacements, comp: OverviewComp, placement?: TierPlacement) {
  const [key, ...aliases] = overviewPlacementKeys(comp);
  for (const alias of aliases) delete placements[alias];
  if (placement) placements[key] = placement;
  else delete placements[key];
}

export function resetOverviewPlacement(comp: OverviewComp, placements?: TierPlacements) {
  const next = { ...placements };
  writePlacement(next, comp);
  return next;
}

// Unranked comps keep one fixed order: sampled comps by mean (lower is better), then comps without a current sample.
export function compareUnranked(a: Indexed, b: Indexed) {
  return Number(!!a.comp.noSample) - Number(!!b.comp.noSample) ||
    (a.comp.noSample || b.comp.noSample ? 0 : a.comp.mean - b.comp.mean || b.comp.games - a.comp.games) ||
    a.index - b.index;
}

/** Applies owner placements to the automatic tiers. Untouched comps keep their automatic tier and relative order. */
export function placeOverviewComps(comps: readonly OverviewComp[], unranked: readonly OverviewComp[] = [], placements?: TierPlacements): Placed {
  const base = [...comps, ...unranked];
  const groups = new Map<string, OverviewComp[]>(tierPlacementGroups.map(group => [group, []]));
  for (const comp of base) if (!overviewPlacement(comp, placements)) groups.get(comp.tier)?.push(comp);
  const moved = base.flatMap((comp, index) => {
    const placement = overviewPlacement(comp, placements);
    return placement ? [{ comp, index, placement }] : [];
  }).sort((a, b) => (a.placement.position ?? Infinity) - (b.placement.position ?? Infinity) || a.index - b.index);
  for (const { comp, placement: { tier, position } } of moved) {
    const list = groups.get(tier)!;
    const at = tier === "unranked" || position === undefined ? list.length : Math.min(Math.max(position - 1, 0), list.length);
    list.splice(at, 0, comp.tier === tier ? comp : { ...comp, tier });
  }
  const order = new Map(base.map((comp, index) => [comp.id, index]));
  return {
    comps: tierPlacementGroups.filter(group => group !== "unranked").flatMap(group => groups.get(group)!),
    unranked: groups.get("unranked")!.map(comp => ({ comp, index: order.get(comp.id) ?? 0 })).sort(compareUnranked).map(({ comp }) => comp),
  };
}

function sameOrder(a: Placed, b: Placed) {
  const key = ({ comps, unranked }: Placed) => [...comps, ...unranked].map(comp => comp.id + ":" + comp.tier).join("|");
  return key(a) === key(b);
}

/** Moves one comp to `index` (0-based, among the target group's other comps) and returns the placements to save. */
export function moveOverviewComp(comps: readonly OverviewComp[], unranked: readonly OverviewComp[], placements: TierPlacements | undefined,
  teamId: string, group: TierPlacementGroup, index: number): TierPlacements {
  const current = placeOverviewComps(comps, unranked, placements);
  const shown = [...current.comps, ...current.unranked];
  const moving = shown.find(comp => comp.teamId === teamId);
  const automatic = [...comps, ...unranked].find(comp => comp.teamId === teamId);
  if (!moving || !automatic || !tierPlacementGroups.includes(group)) return placements ?? {};
  const next: TierPlacements = { ...placements };
  const others = (tier: string) => shown.filter(comp => comp.tier === tier && comp.teamId !== teamId);
  // Positions are rewritten for every owner-placed comp in the touched tiers so the saved order replays exactly.
  const renumber = (list: OverviewComp[]) => list.forEach((comp, i) => {
    const saved = overviewPlacement(comp, next);
    if (saved && saved.position !== i + 1) writePlacement(next, comp, { tier: saved.tier, position: i + 1 });
  });
  if (group === "unranked") writePlacement(next, moving, { tier: group });
  else {
    const target = others(group);
    const at = Math.min(Math.max(Math.trunc(index), 0), target.length);
    target.splice(at, 0, moving);
    writePlacement(next, moving, { tier: group, position: at + 1 });
    renumber(target);
  }
  if (moving.tier !== group && moving.tier !== "unranked") renumber(others(moving.tier));
  const automaticSlot = resetOverviewPlacement(moving, next);
  if (sameOrder(placeOverviewComps(comps, unranked, automaticSlot), placeOverviewComps(comps, unranked, next))) return automaticSlot;
  return next;
}

/** Board tags elsewhere on the site follow published placements; comps moved out of every tier lose their tag. */
export function placedTierByBoard(tierByBoard: OverviewTiersByBoard, placed: Placed, boardsById: Partial<Record<string, string[]>> = {},
  placements?: TierPlacements): OverviewTiersByBoard {
  if (!placements || !Object.keys(placements).length) return tierByBoard;
  const result = { ...tierByBoard };
  for (const comp of [...placed.comps, ...placed.unranked]) {
    if (!overviewPlacement(comp, placements)) continue;
    for (const board of boardsById[comp.id] ?? [comp.teamId]) {
      if (comp.tier === "unranked") delete result[board];
      else result[board] = comp.tier;
    }
  }
  return result;
}
