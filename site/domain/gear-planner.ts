import type { Item, Piece, Season, Unit } from "./types";
import { exactGuideUnits, guideCondition, guideSearchKey, guideTerms, guideWearerQuery, splitGuideConditions } from "./guide-search.ts";

export const inventoryLimit = 10;

export function selectableGear(item: Item) {
  return item.category === "artifact" || item.category === "completed" ||
    item.category === "component" && !["TFT_Item_Spatula", "TFT_Item_FryingPan"].includes(item.id);
}

export type EquippedMember = { piece: Piece; unit: Unit; role?: string };
export type GearSlot = { member: EquippedMember; item: Item; weight: number; parts: string[] };
type ItemIndex = ReadonlyMap<string, Item>;

const coreWeight = (role?: string) => role === "主C" || role === "主输出" ? 3 : role === "主坦" ? 2 : 1;

export function gearSlots(members: EquippedMember[], items: ItemIndex) {
  return members.flatMap(member => member.piece.items.flatMap(id => {
    const item = items.get(id);
    if (!item) return [];
    // Do not decompose special items into components that cannot make them.
    const parts = item.category === "completed" && item.components?.length === 2
      && item.components.every(part => items.get(part)?.category === "component") ? item.components : [];
    return [{ member, item, weight: coreWeight(member.role), parts }];
  })).sort((a,b) => b.weight - a.weight);
}

export function partPriorities(slots: GearSlot[]) {
  const needs = new Map<string, { id: string; count: number; weight: number; uses: GearSlot[] }>();
  for (const slot of slots) {
    for (const id of slot.parts) {
      const row = needs.get(id) ?? { id, count: 0, weight: 0, uses: [] as GearSlot[] };
      row.count++;
      row.weight += slot.weight;
      if (!row.uses.includes(slot)) row.uses.push(slot);
      needs.set(id, row);
    }
  }
  return [...needs.values()].sort((a,b) => b.weight - a.weight ||
    b.uses[0].weight - a.uses[0].weight || b.count - a.count);
}

export type ArtifactRule = { unitId?: string; replaces?: string; kind: "required" | "upgrade" | "option" };
export type HolderStat = { unitId: string; mean?: number; games: number };
export type ArtifactFit = {
  member: EquippedMember; source: "worn" | "guide" | "sample";
  rule?: ArtifactRule; sample?: HolderStat; replaced?: GearSlot;
};

// A wearer's global average never becomes a board's placement or a swap statistic.
// Never suggest dropping a special item or adding a fourth item to a champion.
function canSwap(slot: GearSlot) {
  return slot.item.category === "completed" && !/ThiefsGloves/i.test(slot.item.id);
}

export function artifactFits(members: EquippedMember[], slots: GearSlot[], artifactId: string,
  rules: ArtifactRule[], stats: HolderStat[]): ArtifactFit[] {
  const results: ArtifactFit[] = [];
  for (const member of members) {
    const own = slots.filter(s => s.member === member);
    const worn = own.some(s => s.item.id === artifactId);
    const assigned = rules.filter(r => r.unitId === member.unit.id);
    const rule = assigned.find(r => !r.replaces || own.some(s => s.item.id === r.replaces && canSwap(s)));
    const sample = stats.find(r => r.unitId === member.unit.id && Number.isFinite(r.mean));
    if (!worn && (own.length !== member.piece.items.length || own.length > 3 ||
      own.some(s => /ThiefsGloves/i.test(s.item.id)) || (own.length === 3 && !own.some(canSwap)) ||
      (assigned.length && !rule))) continue;
    if (!worn && !rule && (!sample || !member.piece.items.length ||
      !["主C","主输出","副C","主坦","副坦","物理输出","后期输出"].includes(member.role ?? "") ||
      own.some(s => s.item.category === "artifact"))) continue;
    const replaced = !worn && rule?.replaces ? own.find(s => s.item.id === rule.replaces) : undefined;
    results.push({ member, source: worn ? "worn" : rule ? "guide" : "sample", rule, sample, replaced });
  }
  const direct = results.filter(option => option.source !== "sample");
  return (direct.length ? direct : results).sort(compareFits);
}

// Avoid surfacing a support over the main carry just because the same
// champion happened to do well in a small set of unrelated compositions.
export function compareFits(a: ArtifactFit, b: ArtifactFit) {
  const order = { worn: 0, guide: 1, sample: 2 };
  return order[a.source] - order[b.source] ||
    Number(coreWeight(b.member.role) > 1) - Number(coreWeight(a.member.role) > 1) ||
    Number((b.sample?.games ?? 0) >= 1000) - Number((a.sample?.games ?? 0) >= 1000) ||
    (a.sample?.mean ?? 9) - (b.sample?.mean ?? 9) || (b.sample?.games ?? 0) - (a.sample?.games ?? 0);
}

// Search possible complete recipes before allocating singles. With a contested
// bow, taking the first feasible recipe can block two other finished items.
function bestRecipes(slots: GearSlot[], bag: string[]) {
  const candidates = slots.filter(s => s.parts.length === 2 && s.parts.every(id => bag.includes(id)));
  const memo = new Map<string, GearSlot[]>();
  function pick(index: number, left: string[]): GearSlot[] {
    if (index === candidates.length || left.length < 2) return [];
    const key = index + ":" + left.join(",");
    const found = memo.get(key);
    if (found) return found;
    const current = candidates[index];
    let best = pick(index+1, left);
    const rest = [...left];
    if (current.parts.every(id => take(rest,id))) {
      const withCurrent = [current, ...pick(index+1, rest)];
      if (withCurrent.length > best.length || (withCurrent.length === best.length &&
        totalWeight(withCurrent) >= totalWeight(best))) best = withCurrent;
    }
    memo.set(key,best);
    return best;
  }
  return pick(0, bag);
}

function totalWeight(slots: GearSlot[]) {
  return slots.reduce((total, slot) => total + slot.weight, 0);
}

function take(bag: string[], id: string) {
  const index = bag.indexOf(id);
  if (index < 0) return false;
  bag.splice(index,1);
  return true;
}

function allocate(slots: GearSlot[], owned: string[], swapped?: GearSlot) {
  const bag = [...owned];
  const kept = slots.filter(slot => slot !== swapped && slot.item.category !== "artifact");
  const ready = kept.filter(s => take(bag, s.item.id));
  const available = kept.filter(s => !ready.includes(s) && s.parts.length);
  const crafted = bestRecipes(available, bag);
  for (const slot of crafted) for (const part of slot.parts) take(bag,part);
  const remaining = available.filter(s => !crafted.includes(s));
  const partial = remaining.flatMap(slot => {
    const needed = slot.parts.filter(id => !take(bag,id));
    return needed.length === 1 ? [{ slot, missing: needed[0] }] : [];
  });
  const covered = owned.length - bag.length;
  const roleScore = totalWeight(ready) * 2 + totalWeight(crafted) * 2 + totalWeight(partial.map(p => p.slot));
  return { ready, crafted, partial, remaining, unused: bag, covered, roleScore, swapped };
}

export function compareUse(a: ReturnType<typeof allocate>, b: ReturnType<typeof allocate>) {
  return b.covered - a.covered || b.ready.length - a.ready.length ||
    b.crafted.length - a.crafted.length || b.roleScore - a.roleScore;
}

export function matchLoadout(slots: GearSlot[], owned: string[], fit?: ArtifactFit) {
  if (fit?.replaced) return allocate(slots, owned, fit.replaced);
  if (!fit || fit.source === "worn" || fit.member.piece.items.length < 3) return allocate(slots, owned);
  // Keep the swap that actually produced the displayed allocation. For a tie
  // preserve the earlier items in the original board, without inferring power.
  const options = slots.filter(s => s.member === fit.member && canSwap(s));
  return options.reverse().map(option => allocate(slots, owned, option)).sort(compareUse)[0];
}

// Only explicit alternatives are interchangeable. Other conditions (such as
// a hero augment) must remain visible even if an artifact matches.
export function unmetConditions<T extends { id: string; kind: string; anyOf?: string }>(rows: T[], owned?: string) {
  const met = rows.find(row => row.id === owned)?.anyOf;
  const groups = new Map<string | T, T[]>();
  for (const row of rows) {
    if (row.kind !== "required" || row.id === owned || (met && row.anyOf === met)) continue;
    const group = row.anyOf ?? row;
    const entries = groups.get(group) ?? [];
    entries.push(row);
    groups.set(group, entries);
  }
  return [...groups.values()];
}

export function inventoryItemKey(item: Item) {
  return item.id.replace(/^TFT_Item_/, "").replace(/^DA_Artifact_/, "@");
}

// Existing bookmarks encode equipment in gearUnit. Keep the query intact for
// filtering and navigation, but expose the player's own nickname in the input.
export function gearFilterView(focus: string) {
  const terms = splitGuideConditions(focus);
  const wearers = terms.flatMap(term => guideWearerQuery(term) ?? []);
  const text = wearers.length ? terms.map(term => guideWearerQuery(term)?.unit ?? term).join(" + ") : focus;
  return { text, wearers, wearer: terms.length === 1 ? wearers[0] : undefined };
}

/** Search predicates are deduplicated, owned gear is a multiset. */
export function planFromSearch(query: string, season: Season, aliases: (item: Item) => string[]) {
  const picked: string[] = [];
  const focus = new Set<string>();
  let artifact = false;
  const isUnit = (term: string) => exactGuideUnits(season.units, term).length > 0;
  for (const term of guideTerms(query)) {
    const clause = guideCondition(term);
    if (clause.excluded) continue;
    const { wearer } = clause;
    const input = (wearer?.item ?? clause.term).replace(/^(?:我合了|已合成?|散件[：:]?)/, "").trim();
    const twoBows = /^(?:两|二|2)把?(?:反曲之?)?弓$/.test(input);
    const key = guideSearchKey(twoBows || input === "弓" ? "反曲弓" : input);
    const item = season.items.find(i => selectableGear(i) && aliases(i).some(name => guideSearchKey(name) === key));
    if (!item) {
      if (!wearer && isUnit(input)) focus.add(input);
      continue;
    }
    if (item.category === "artifact" && artifact || picked.length >= inventoryLimit) continue;
    if (item.category === "artifact") artifact = true;
    picked.push(inventoryItemKey(item));
    if (twoBows && picked.length < inventoryLimit) picked.push(inventoryItemKey(item));
    if (wearer && isUnit(wearer.unit)) focus.add(clause.term);
  }
  const unit = [...focus].join(" + ");
  return { gear: picked.join(".") || "pick", gearUnit: unit.length <= 36 ? unit : "" };
}
