import { confirmedTraitLevel } from "./trait-activation.mjs";
import { createId } from "./id.ts";
import { isSmeechCandidate, isSmeechFrontline } from "./smeech-links.ts";
import type { BoardSetup, Item, Piece, PieceLoadout, Team, Trait, Unit } from "./types";

export const akaliForms = ["akali-kda", "akali-true-damage"] as const;
export function usedPopulation(pieces: Pick<Piece, "unitId">[]) {
  return pieces.reduce((sum, piece) => sum + (piece.unitId === "baron-nashor" ? 2 : 1), 0);
}
export function boardPopulation(board: Pick<BoardSetup, "pieces" | "flexSlots">) {
  return usedPopulation(board.pieces) + (board.flexSlots?.length ?? 0);
}

export function conflictingForm(pieces: Piece[], requested: string) {
  return akaliForms.includes(requested as typeof akaliForms[number])
    ? pieces.find(piece => piece.unitId !== requested && akaliForms.some(id => id === piece.unitId))
    : undefined;
}
export function mixedForms(pieces: Piece[]) {
  return akaliForms.every(id => pieces.some(piece => piece.unitId === id));
}
export function switchForm(pieces: Piece[], target: string) {
  if (!akaliForms.some(id => id === target)) return pieces;
  return pieces.map(piece => akaliForms.some(id => id === piece.unitId) ? { ...piece, unitId: target } : piece);
}
export function traitGroup(trait: Trait & { active: boolean }) {
  if (trait.dynamic) return "动态待定";
  if (!trait.active) return "未达档";
  return trait.thresholds.some(level => level > 1) ? "已开常规" : "已开专属";
}
export function traitLines(counts: ReturnType<typeof traitCounts>) {
  return (["已开常规", "已开专属", "未达档", "动态待定"] as const).flatMap(group => {
    const entries = counts.filter(trait => traitGroup(trait) === group);
    const labels = entries.map(trait => {
      if (trait.dynamic) return trait.name + "（按本局成员）";
      const value = trait.active ? trait.level : trait.count;
      return trait.name + " " + value + (trait.countMode === "stars" ? " 星" : "");
    });
    return entries.length ? [[group + " " + entries.length + " · ", ...labels]] : [];
  });
}

export function relatedUnitIds(selectedId: string | null, units: Unit[], extraTraitIds: readonly string[] = []) {
  const selected = units.find((unit) => unit.id === selectedId);
  if (!selected) return new Set<string>();
  const traits = new Set([...selected.traits, ...extraTraitIds]);
  return new Set(
    units
      .filter(
        (unit) =>
          unit.id === selected.id || unit.traits.some((id) => traits.has(id)),
      )
      .map((unit) => unit.id),
  );
}

export function equippedTraitIds(piece: Pick<Piece, "items">, items: ReadonlyMap<string, Item>) {
  return piece.items.map(id => items.get(id)?.traitId).filter((id): id is string => !!id);
}

export function traitCounts(
  pieces: Piece[],
  units: Unit[],
  traits: Trait[],
  items: Item[],
  medleyMembers?: ReadonlySet<string>,
) {
  const unitMap = new Map(units.map((unit) => [unit.id, unit]));
  const itemMap = new Map(items.map((item) => [item.id, item]));
  const members = new Map<string, Map<string, number>>();
  for (const piece of pieces) {
    const unit = unitMap.get(piece.unitId);
    if (!unit) continue;
    const ids = new Set([...unit.traits, ...equippedTraitIds(piece, itemMap)]);
    if (medleyMembers && (medleyMembers.has(unit.id) || unit.id === "sona")) ids.add("collab");
    for (const id of ids) {
      const set = members.get(id) ?? new Map<string, number>();
      set.set(unit.nameEn, Math.max(set.get(unit.nameEn) ?? 0, piece.stars));
      members.set(id, set);
    }
  }
  return traits
    .map((trait) => {
      const entries = members.get(trait.id);
      const count =
        trait.countMode === "stars"
          ? [...(entries?.values() ?? [])].reduce(
              (sum, stars) => sum + stars,
              0,
            )
          : (entries?.size ?? 0);
      const resolved = medleyMembers && trait.id === "collab" ? { ...trait, dynamic: false } : trait;
      const level = confirmedTraitLevel(resolved, count);
      return { ...resolved, count, active: level > 0, level };
    })
    .filter((trait) => trait.count > 0)
    .sort((a, b) => Number(b.active) - Number(a.active) || b.count - a.count);
}

export function movePiece(
  pieces: Piece[],
  instanceId: string,
  position: number,
): Piece[] {
  if (!Number.isInteger(position) || position < 0 || position >= 28)
    return pieces;
  const source = pieces.find((piece) => piece.instanceId === instanceId);
  if (!source || source.position === position) return pieces;
  return pieces.map((piece) =>
    piece.instanceId === instanceId
      ? { ...piece, position }
      : piece.position === position
        ? { ...piece, position: source.position }
        : piece,
  );
}

export function stackPiece(pieces: Piece[], alternate: PieceLoadout, position: number): Piece[] {
  const target = pieces.find(piece => piece.position === position);
  if (!target || target.alternate || pieces.some(piece => piece.instanceId === alternate.instanceId)) return pieces;
  return pieces.map(piece => piece === target ? { ...piece, alternate } : piece);
}

export function switchAlternate(pieces: Piece[], instanceId: string): Piece[] {
  const current = pieces.find(piece => piece.instanceId === instanceId);
  if (!current?.alternate) return pieces;
  const { position, alternate, ...loadout } = current;
  const next = pieces.map(piece => piece === current ? { ...alternate, position, alternate: loadout } : piece);
  return mixedForms(next) ? pieces : next;
}

export function splitAlternate(pieces: Piece[], instanceId: string, position: number): Piece[] {
  if (!Number.isInteger(position) || position < 0 || position >= 28 || pieces.some(piece => piece.position === position)) return pieces;
  const current = pieces.find(piece => piece.instanceId === instanceId);
  if (!current?.alternate || conflictingForm(pieces, current.alternate.unitId)) return pieces;
  const { alternate, ...active } = current;
  return [...pieces.map(piece => piece === current ? active : piece), { ...alternate, position }];
}

export function emptyTeam(): Team {
  return {
    id: createId(),
    name: "未命名阵容",
    category: "待分类",
    pieces: [],
    notes: "",
    revision: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function teamFromCombo(code: string, units: Unit[], traits: Trait[]): Team | null {
  if (!code || code.length > 350) return null;
  const roster = code.split(".");
  const smeech = roster.length === 9 || roster.length === 10;
  if (roster.length !== 8 && !smeech) return null;
  const byId = new Map(units.map(unit => [unit.id, unit]));
  const pieces: Piece[] = [];
  const names = new Set<string>();
  const slots = [7, 9, 11, 13, 21, 23, 25, 27];
  const frontline = [3, 2, 4, 1, 5, 0, 6, 10, 9, 11];
  const backline = [24, 23, 25, 22, 26, 21, 27, 17, 16, 18];
  for (const token of roster) {
    const match = /^([a-z0-9-]+)(:2)?$/.exec(token);
    const unit = match && byId.get(match[1]);
    if (!unit || names.has(unit.nameEn) || (smeech && (!isSmeechCandidate(unit) || match[2]))) return null;
    names.add(unit.nameEn);
    const position = smeech ? (isSmeechFrontline(unit) ? frontline : backline).shift()! : slots[pieces.length];
    pieces.push({ instanceId: createId(), unitId: unit.id, position, stars: match[2] ? 2 : 1, items: [] });
  }
  if (!smeech && (usedPopulation(pieces) !== 8 || traitCounts(pieces, units, traits, []).filter(t => traitGroup(t) === "已开常规").length < 8)) return null;
  const label = [...pieces].sort((a, b) => byId.get(b.unitId)!.cost - byId.get(a.unitId)!.cost).slice(0,2).map(p => byId.get(p.unitId)!.name).join("、");
  return { ...emptyTeam(), name: smeech ? `${roster.length} 人口史密奇 · ${label}` : "八人口 · " + label, pieces };
}

export const instrumentLabels = { maracas: "砂槌", rainstick: "雨棍", infernalIdol: "地狱偶像" } as const;

export function teamText(
  team: Team,
  units: Unit[],
  traits: Trait[],
  items: Item[],
) {
  const cell = (position: number) => `第${Math.floor(position / 7) + 1}排第${(position % 7) + 1}格`;
  function describe(piece: PieceLoadout, position: number) {
    const name = units.find(unit => unit.id === piece.unitId)?.name ?? piece.unitId;
    const gear = piece.items.map(id => items.find(item => item.id === id)?.name ?? id);
    return [name + " " + piece.stars + "星", cell(position), ...(gear.length ? [gear.join("、")] : [])].join(" · ");
  }
  const lines = [team.name, usedPopulation(team.pieces) + " 人口"];
  for (const piece of team.pieces) {
    lines.push(describe(piece, piece.position));
    if (piece.alternate) lines.push("替补 · " + describe(piece.alternate, piece.position));
  }
  for (const id of Object.keys(instrumentLabels) as (keyof typeof instrumentLabels)[]) {
    const position = team.instrumentPositions?.[id];
    if (position !== undefined) lines.push("乐器 · " + instrumentLabels[id] + " · " + cell(position));
  }
  const active = traitCounts(team.pieces, units, traits, items);
  for (const [label, ...entries] of traitLines(active)) lines.push(label + entries.join(" / "));
  if (team.notes) lines.push(team.notes);
  return lines.join("\n");
}
