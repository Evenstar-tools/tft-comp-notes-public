import seasonData from "../data/season.json" with { type: "json" };
import catalog from "../data/medley-groups.json" with { type: "json" };
import traitReference from "../data/trait-reference.json" with { type: "json" };
import { canonicalGuidePath, guidePublicSlug } from "./guide-slugs.ts";
import { isSmeechCandidate, isSmeechFrontline } from "./smeech-links.ts";
import { confirmedTraitLevel } from "./trait-activation.mjs";
import { hasUnlockCondition } from "./unlocks.ts";
import type { Team, Piece, Season } from "./types";

export type SmeechInput = {
  handUnitIds: string[];
  medleyGroup?: number;
  requireMedley3: boolean;
  emblems: string[];
  crown: boolean;
  unlockedUnitIds: string[];
  preferFourCost: boolean;
};

export type SmeechGuideBoard = {
  sectionId: string;
  teamId: string;
  title: string;
  unitIds: string[];
  coreIds: string[];
};

export type SmeechGuideLink = { title: string; href: string; medley107?: true };
type ActiveTrait = { id: string; count: number; level: number; emblemCount: number };
export type SmeechBoard = {
  unitIds: string[];
  tanks: string[];
  carries: string[];
  flex: string[];
  activeTraits: ActiveTrait[];
  medleyCount: number;
  fiveCostCount: number;
  missingCount: number;
  matchedGuides: SmeechGuideLink[];
};

export const defaultSmeechInput: SmeechInput = {
  handUnitIds: [], requireMedley3: true, emblems: [], crown: false, unlockedUnitIds: [], preferFourCost: true,
};

const season = seasonData as Season;
const traits = season.traits.filter(trait => trait.thresholds.some(level => level > 1) && (!trait.dynamic || trait.id === "collab"));
const traitIndices = new Map(traits.map((trait, i) => [trait.id, i]));
const collabIndex = traitIndices.get("collab")!;
const medleyGroups = new Map(catalog.groups.map(group => [group.number, new Set(group.unitIds)]));
const carryTraits = new Set(["hitmaker", "encore", "arcanist", "swiftstriker", "trickshot", "renegade", "slayer"]);
// Season data supplies costs and traits. These overrides cover item holders with a utility or mixed class.
const utilityCarries = new Set(["ahri", "akali-kda", "akali-true-damage", "aphelios", "gwen", "mordekaiser", "xayah"]);
const utilityTanks = new Set(["alistar", "garen", "wukong"]);
const names = new Map<string, number>();
const units = season.units.filter(isSmeechCandidate).map((unit, index) => {
  if (!names.has(unit.nameEn)) names.set(unit.nameEn, names.size);
  const frontline = isSmeechFrontline(unit);
  const traits = unit.traits.flatMap(id => {
    const i = traitIndices.get(id);
    return i === undefined || i === collabIndex ? [] : [i];
  });
  return {
    ...unit, index, traits, nameIndex: names.get(unit.nameEn)!, locked: hasUnlockCondition(unit),
    tank: unit.cost === 4 && (frontline || utilityTanks.has(unit.id)),
    carry: unit.cost >= 4 && !frontline && !utilityTanks.has(unit.id) &&
      (utilityCarries.has(unit.id) || unit.traits.some(id => carryTraits.has(id))),
  };
});
const unitById = new Map(units.map(unit => [unit.id, unit]));
type SolverUnit = typeof units[number];

export const smeechEmblemIds = traits.filter(trait => {
  const reference: { emblem?: unknown } | undefined = (traitReference as Record<string, { emblem?: unknown }>)[trait.id];
  return Boolean(reference?.emblem);
}).map(trait => trait.id);
const emblemIds = new Set(smeechEmblemIds);

export function readSmeechMedleyGroup(raw: unknown) {
  if (typeof raw !== "string" || !/^\d{1,2}$/.test(raw)) return undefined;
  const number = Number(raw);
  return medleyGroups.has(number) ? number : undefined;
}

export function parseSmeechParams(params: Pick<URLSearchParams, "get">): SmeechInput {
  const crown = params.get("crown") === "1";
  const tokens = params.get("hand")?.split(/[,.]/).map(token => token.replace(/:2$/, "")) ?? [];
  const heldNames = new Set<number>();
  const handUnitIds = tokens.filter(id => {
    const unit = unitById.get(id);
    if (!unit || heldNames.has(unit.nameIndex)) return false;
    heldNames.add(unit.nameIndex);
    return true;
  }).slice(0, crown ? 10 : 9);
  // A named card in an incoming hand is already owned, so its unlock is confirmed.
  const unlockedUnitIds = [...new Set([...(params.get("unlocked")?.split(",") ?? []), ...handUnitIds])]
    .filter(id => unitById.get(id)?.locked);
  return {
    crown, handUnitIds, unlockedUnitIds,
    medleyGroup: readSmeechMedleyGroup(params.get("medley")),
    emblems: (params.get("emblems")?.split(",") ?? []).filter(id => emblemIds.has(id)).slice(0, 3),
    requireMedley3: params.get("keepMedley") !== "0",
    preferFourCost: params.get("fourCost") !== "0",
  };
}

export function smeechPlannerPath(input: SmeechInput) {
  const params = new URLSearchParams();
  if (input.handUnitIds.length) params.set("hand", input.handUnitIds.join(","));
  if (input.medleyGroup !== undefined) params.set("medley", String(input.medleyGroup));
  if (input.emblems.length) params.set("emblems", input.emblems.join(","));
  if (input.crown) params.set("crown", "1");
  if (input.unlockedUnitIds.length) params.set("unlocked", input.unlockedUnitIds.join(","));
  if (input.medleyGroup !== undefined && !input.requireMedley3) params.set("keepMedley", "0");
  if (!input.preferFourCost) params.set("fourCost", "0");
  return "/combos" + (params.size ? "?" + params : "");
}

// Keep the canonical, bounded planner URL as the condition snapshot. Recompute the
// target from the selected roster rather than trusting a count in a shared link.
export function comboPlanFor(team: Team, from: string | null): Team["comboPlan"] {
  if (!from || from.length > 2048 || !/^\/combos(?:\?|$)/.test(from) || team.pieces.length < 9) return;
  const input = parseSmeechParams(new URLSearchParams(from.slice(7)));
  if (input.crown !== (team.pieces.length === 10)) return;
  const target = smeechRosterCheck({ ...input, handUnitIds: team.pieces.map(p => p.unitId) }).active;
  if (target) return { v: 1, from: smeechPlannerPath(input), target };
}

export function comboRequirements(plan?: Team["comboPlan"]) {
  if (plan?.v !== 1) return;
  const input = parseSmeechParams(new URLSearchParams(plan.from.slice(7)));
  return { ...input, members: input.medleyGroup ? medleyGroups.get(input.medleyGroup) : undefined };
}

export function missingEmblems(pieces: Piece[], requested: readonly string[]) {
  const missing = [...requested];
  const worn = new Set<string>();
  for (const piece of pieces) {
    const unit = season.units.find(row => row.id === piece.unitId);
    if (!unit) continue;
    for (const id of piece.items) {
      if (!id.startsWith("emblem-")) continue;
      const trait = id.slice(7), index = missing.indexOf(trait);
      const holder = unit.nameEn + ":" + trait;
      if (index < 0 || unit.traits.includes(trait) || worn.has(holder)) continue;
      worn.add(holder);
      missing.splice(index, 1);
    }
  }
  return missing;
}

export function findSmeechMedleyGuide(guides: readonly SmeechGuideBoard[]): SmeechGuideLink | undefined {
  const board = guides.find(guide => guidePublicSlug(guide.sectionId) === "medley-sona");
  return board && { title: "合奏琴女 107", href: canonicalGuidePath(board.sectionId), medley107: true };
}

export function matchSmeechGuides(
  board: Pick<SmeechBoard, "unitIds" | "tanks" | "carries">,
  guides: readonly SmeechGuideBoard[],
  keepMedley: boolean,
): SmeechGuideLink[] {
  const members = new Set(board.unitIds);
  const core = new Set([...board.tanks, ...board.carries]);
  const ranked = guides.flatMap(guide => {
    if (guidePublicSlug(guide.sectionId) === "medley-sona") return [];
    const overlap = guide.unitIds.filter(id => members.has(id)).length;
    const coreOverlap = guide.coreIds.filter(id => core.has(id)).length;
    if (overlap < (coreOverlap ? 3 : 5)) return [];
    return [{ guide, score: coreOverlap * 12 + overlap * 2 - Math.abs(guide.unitIds.length - board.unitIds.length) * 0.25 }];
  }).sort((a, b) => b.score - a.score);
  const matched: SmeechGuideLink[] = [];
  const special = keepMedley ? findSmeechMedleyGuide(guides) : undefined;
  const sections = new Set<string>();
  for (const { guide } of ranked) {
    if (sections.has(guide.sectionId)) continue;
    sections.add(guide.sectionId);
    matched.push({ title: guide.title, href: canonicalGuidePath(guide.sectionId, guide.teamId) });
    if (matched.length >= (special ? 1 : 2)) break;
  }
  if (special) matched.push(special);
  return matched;
}

const minimumTraits = 9;
const minimumMedley = traits[collabIndex].thresholds[0];
const maxResults = 12;
const minCounts = traits.map(trait => trait.thresholds[0]);

// Evaluate the roster itself, without the solver's extra cards and role preferences.
export function smeechRosterCheck(input: SmeechInput) {
  const members = input.medleyGroup === undefined ? undefined : medleyGroups.get(input.medleyGroup);
  const counts = new Uint8Array(traits.length);
  const seen = new Set<number>();
  for (const id of input.handUnitIds) {
    const unit = unitById.get(id);
    if (!unit || seen.has(unit.nameIndex)) continue;
    seen.add(unit.nameIndex);
    for (const index of unit.traits) counts[index]++;
    if (members?.has(id)) counts[collabIndex]++;
  }
  for (const id of input.emblems.filter(id => emblemIds.has(id)).slice(0, 3)) counts[traitIndices.get(id)!]++;
  return {
    active: minCounts.reduce((sum, min, i) => sum + Number(counts[i] >= min), 0),
    required: minimumTraits,
    medley: counts[collabIndex],
    medleyRequired: members && input.requireMedley3 ? minimumMedley : 0,
  };
}
function traitValue(index: number, count: number) {
  const minimum = minCounts[index];
  if (count < minimum) return Math.max(0, count - 1) * 30 + (count ? 44 : 0);
  const trait = traits[index];
  const tier = trait.id === "collab" ? trait.thresholds.filter(tier => tier <= count).length :
    trait.thresholds.filter(tier => tier <= confirmedTraitLevel(trait, count)).length;
  return 900 + tier * 45;
}

const traitGains = traits.map((_, i) => Array.from({ length: 14 }, (_, count) =>
  traitValue(i, count + 1) - traitValue(i, count)));
const tierByCount = traits.map(trait => Array.from({ length: 14 }, (_, count) =>
  trait.id === "collab" ? (trait.thresholds.findLast(level => count >= level) ?? 0) : confirmedTraitLevel(trait, count)));

function rolePower(unit: SolverUnit, counts: Uint8Array) {
  let power = 0;
  for (const index of unit.traits) {
    const level = tierByCount[index][counts[index]];
    if (level) power += 2 + level + Number(traits[index].axis === "column") * 2;
  }
  return power;
}

type RankedBoard = { key: string; indices: number[]; score: number; fiveCostCount: number };

export function solveSmeech(input: SmeechInput, guides: readonly SmeechGuideBoard[] = []): SmeechBoard[] {
  const population = input.crown ? 10 : 9;
  const unlocked = new Set(input.unlockedUnitIds);
  const available = units.filter(unit => !unit.locked || unlocked.has(unit.id));
  const availableIds = new Set(available.map(unit => unit.id));
  const hand = [...new Set(input.handUnitIds)].map(id => unitById.get(id));
  if (hand.length > population || hand.some(unit => !unit || !availableIds.has(unit.id))) return [];
  const locked = hand as SolverUnit[];
  const usedNames = new Uint8Array(names.size);
  for (const unit of locked) {
    if (usedNames[unit.nameIndex]) return [];
    usedNames[unit.nameIndex] = 1;
  }
  const members = input.medleyGroup === undefined ? undefined : medleyGroups.get(input.medleyGroup);
  const medley = Uint8Array.from(units, unit => Number(!!members?.has(unit.id)));
  const keepMedley = !!members && input.requireMedley3;
  const emblemCounts = new Uint8Array(traits.length);
  for (const id of input.emblems.filter(id => emblemIds.has(id)).slice(0, 3)) emblemCounts[traitIndices.get(id)!]++;
  const counts = emblemCounts.slice();
  const board = locked.slice();
  const missing = population - locked.length;
  const strict: RankedBoard[] = [];
  const fallback: RankedBoard[] = [];
  let active = minCounts.reduce((sum, min, i) => sum + Number(counts[i] >= min), 0);
  let tanks = 0, carries = 0, fives = 0, cost = 0;

  function change(unit: SolverUnit, step: 1 | -1) {
    usedNames[unit.nameIndex] += step;
    tanks += unit.tank ? step : 0;
    carries += unit.carry ? step : 0;
    fives += unit.cost === 5 ? step : 0;
    cost += step * unit.cost;
    for (const index of unit.traits) {
      if (counts[index] === minCounts[index] - Number(step === 1)) active += step;
      counts[index] += step;
    }
    if (medley[unit.index]) {
      if (counts[collabIndex] === minimumMedley - Number(step === 1)) active += step;
      counts[collabIndex] += step;
    }
  }
  // Initialize from the locked roster while keeping the duplicate-name guard in change().
  usedNames.fill(0);
  for (const unit of locked) change(unit, 1);

  function collect() {
    if (active < minimumTraits || (keepMedley && counts[collabIndex] < minimumMedley)) return;
    const hasRoles = tanks > 0 && carries > 0;
    const bucket = hasRoles ? strict : fallback;
    let tankPower = 0, carryPower = 0;
    for (const unit of board) {
      if (unit.tank) tankPower = Math.max(tankPower, rolePower(unit, counts));
      if (unit.carry) carryPower = Math.max(carryPower, rolePower(unit, counts));
    }
    const score = (hasRoles ? 0 : Number(tanks > 0 || carries > 0) * 1000000) + (input.preferFourCost
      ? -fives * 100000 + (tankPower + carryPower) * 100 + active * 40 - cost
      : (tankPower + carryPower) * 100 + active * 75 + cost * 4);
    const tail = bucket[maxResults - 1];
    if (tail && score < tail.score) return;
    const indices = board.map(unit => unit.index).sort((a, b) => a - b);
    const key = indices.join(".");
    if (bucket.some(entry => entry.key === key)) return;
    bucket.push({ key, indices, score, fiveCostCount: fives });
    bucket.sort((a, b) => b.score - a.score || (a.key < b.key ? -1 : 1));
    if (bucket.length > maxResults) bucket.pop();
  }

  // Exact enumeration stays small for a nearly complete hand.
  function complete(start: number) {
    if (board.length === population) return collect();
    for (let i = start; i <= available.length - (population - board.length); i++) {
      const unit = available[i];
      if (usedNames[unit.nameIndex]) continue;
      change(unit, 1);
      board.push(unit);
      complete(i + 1);
      board.pop();
      change(unit, -1);
    }
  }

  if (missing <= 2) {
    complete(0);
  } else {
    // Multi-start greedy fill plus one-card swaps. Marginal trait gains keep the
    // search local to the changed card, and restarts explore different cores.
    const cheap = available.filter(unit => unit.cost < 5);
    let random = 0x6d2b79f5;
    function noise() {
      random ^= random << 13;
      random ^= random >>> 17;
      random ^= random << 5;
      return (random >>> 0) / 4294967296;
    }
    function pick(pool: SolverUnit[], spread: number, protectRoles: boolean) {
      let best: SolverUnit | undefined;
      let bestScore = -Infinity;
      for (const unit of pool) {
        if (usedNames[unit.nameIndex]) continue;
        let score = unit.cost * (input.preferFourCost ? -9 : 15);
        if (input.preferFourCost && unit.cost === 5) score -= 170;
        if (unit.tank) score += tanks ? 30 : protectRoles ? 2200 : 140;
        if (unit.carry) score += carries ? 30 : protectRoles ? 2200 : 140;
        for (const index of unit.traits) score += traitGains[index][counts[index]];
        if (medley[unit.index]) {
          score += traitGains[collabIndex][counts[collabIndex]];
          if (keepMedley && counts[collabIndex] < minimumMedley) score += 3300;
        }
        if (spread) score += noise() * spread;
        if (score > bestScore) {
          best = unit;
          bestScore = score;
        }
      }
      return best;
    }
    for (let attempt = 0; attempt < 44; attempt++) {
      if (attempt >= 24 && strict.length === maxResults && (!input.preferFourCost || strict.every(entry => entry.fiveCostCount === fives))) break;
      const protectRoles = attempt < 28 || strict.length > 0;
      const reuse = attempt >= 12 && attempt % 2 === 1;
      const found = strict.length ? strict : fallback;
      const seed = reuse ? found[Math.floor(noise() * found.length)] : undefined;
      const pool = input.preferFourCost && attempt % 3 !== 2 && (!seed || seed.fiveCostCount === fives) ? cheap : available;
      const spread = [350, 850, 1450, 2300][attempt % 4];
      if (seed) {
        const additions = seed.indices.map(index => units[index]).filter(unit => !usedNames[unit.nameIndex]);
        for (let i = 0; i < 2; i++) additions.splice(Math.floor(noise() * additions.length), 1);
        for (const unit of additions) {
          change(unit, 1);
          board.push(unit);
        }
      }
      while (board.length < population) {
        const unit = pick(pool, spread, protectRoles);
        if (!unit) break;
        change(unit, 1);
        board.push(unit);
      }
      if (board.length === population) {
        collect();
        for (let sweep = 0; sweep < 3; sweep++) {
          let changed = false;
          const offset = Math.floor(noise() * missing);
          for (let i = 0; i < missing; i++) {
            const slot = locked.length + (i + offset) % missing;
            const prior = board[slot];
            change(prior, -1);
            const next = pick(pool, sweep === 0 ? 60 : 0, protectRoles)!;
            board[slot] = next;
            change(next, 1);
            if (next !== prior) {
              changed = true;
              collect();
            }
          }
          if (!changed) break;
        }
      }
      while (board.length > locked.length) change(board.pop()!, -1);
    }
    if (missing === 3 && strict.length < maxResults) complete(0);
  }

  return (strict.length ? strict : fallback).map(entry => {
    const roster = entry.indices.map(index => units[index]);
    for (const unit of locked) change(unit, -1);
    for (const unit of roster) change(unit, 1);
    const byRole = (role: "tank" | "carry") => roster.filter(unit => unit[role])
      .sort((a, b) => rolePower(b, counts) - rolePower(a, counts) || b.cost - a.cost).map(unit => unit.id);
    const result: SmeechBoard = {
      unitIds: roster.map(unit => unit.id),
      tanks: byRole("tank"),
      carries: byRole("carry"),
      flex: roster.filter(unit => !unit.tank && !unit.carry).map(unit => unit.id),
      activeTraits: traits.flatMap((trait, i) => counts[i] >= minCounts[i] ? [{
        id: trait.id, count: counts[i], level: tierByCount[i][counts[i]], emblemCount: emblemCounts[i],
      }] : []),
      medleyCount: counts[collabIndex], fiveCostCount: entry.fiveCostCount, missingCount: missing,
      matchedGuides: [],
    };
    for (const unit of roster) change(unit, -1);
    for (const unit of locked) change(unit, 1);
    result.matchedGuides = matchSmeechGuides(result, guides, keepMedley);
    return result;
  });
}
