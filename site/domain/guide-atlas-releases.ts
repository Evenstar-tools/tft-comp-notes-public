import { boardNeighbors } from "./board-layout.ts";
import type { ItemGuideUse } from "./gear-library";
import { heroGuideGroups, type HeroGuideIndex } from "./hero-guides.ts";
import { displayGuideName } from "./trait-names.mjs";
import type { Piece } from "./types";

type HeroGuide = HeroGuideIndex[string][number];
type AtlasBoard = { section: string; primary?: boolean; title: string; name: string };
type Layout = { pieces: Piece[] };
export type AtlasReleases = Record<string, AtlasBoard & { version: number; base: Layout; layout: Layout }>;
export type AtlasFallback = AtlasBoard & { id: string; team: Layout };

function representative(pieces: Piece[], unit: string) {
  return pieces.filter(p => p.unitId === unit)
    .sort((a, b) => b.items.length - a.items.length || b.stars - a.stars)[0];
}

function heroRow(boardId: string, board: AtlasBoard, pieces: Piece[], unit: string, old?: HeroGuide): HeroGuide | undefined {
  const piece = representative(pieces, unit);
  if (!piece) return;
  const { position, stars, items } = piece;
  const nearby = unit === "amumu" && old?.role === "主坦" && position < 7 ? boardNeighbors(position) : undefined;
  const positioning = nearby && !pieces.some(other => nearby.includes(other.position))
    ? "前排单顶，开战时身边六格留空。" : undefined;
  // Keep authored roles on the same board only. A replacement is not necessarily its predecessor's carry.
  return { id: board.section, title: board.title, board: board.name, boardId, group: heroGuideGroups[3],
    ...old, example: { position, stars, items, positioning } };
}

export function releasedHeroGuides(rows: HeroGuide[], unit: string, releases: AtlasReleases, alternatives: AtlasFallback[] = []) {
  const byGuide = new Map(rows.map(row => [row.id, row]));
  const missing = new Set<string>();
  for (const row of rows) {
    const edit = releases[row.boardId];
    if (edit?.section !== row.id) continue;
    const next = heroRow(row.boardId, edit, edit.layout.pieces, unit, row);
    if (next) byGuide.set(row.id, next);
    else {
      byGuide.delete(row.id);
      missing.add(row.id);
    }
  }
  for (const [id, edit] of Object.entries(releases)) {
    const active = byGuide.get(edit.section);
    if (active && (active.boardId === id || !edit.primary)) continue;
    const next = heroRow(id, edit, edit.layout.pieces, unit);
    if (!next) continue;
    byGuide.set(edit.section, next);
    if (edit.primary) missing.delete(edit.section);
  }
  for (const board of alternatives) {
    if (!missing.has(board.section) || releases[board.id] || (byGuide.has(board.section) && !board.primary)) continue;
    const next = heroRow(board.id, board, board.team.pieces, unit);
    if (next) byGuide.set(board.section, next);
  }
  const guides = [...byGuide.values()].sort((a, b) => heroGuideGroups.indexOf(a.group) - heroGuideGroups.indexOf(b.group));
  return { guides, missing };
}

export function releasedItemUses(uses: ItemGuideUse[], itemId: string, releases: AtlasReleases) {
  const changed = Object.entries(releases).filter(([, edit]) =>
    [edit.base, edit.layout].some(board => board.pieces.some(piece => piece.items.includes(itemId))));
  if (!changed.length) return uses;
  // Rebuild an edited board as a unit, including portraits of non-holders.
  const sections = new Map<string, Map<string, ItemGuideUse[]>>();
  // The library shows five guides. Keep new wearers visible even for common items.
  for (const [, edit] of changed) {
    if (edit.layout.pieces.some(p => p.items.includes(itemId) &&
        !edit.base.pieces.some(before => before.unitId === p.unitId && before.items.includes(itemId)))) {
      sections.set(edit.section, new Map());
    }
  }
  for (const use of uses) {
    const boards = sections.get(use.sectionId) ?? new Map<string, ItemGuideUse[]>();
    const rows = boards.get(use.teamId) ?? [];
    rows.push(use);
    boards.set(use.teamId, rows);
    sections.set(use.sectionId, boards);
  }
  for (const [teamId, edit] of changed) {
    const sectionId = edit.section;
    const boards = sections.get(sectionId) ?? new Map<string, ItemGuideUse[]>();
    const original = boards.get(teamId)?.[0];
    const ids = edit.layout.pieces.map(p => p.unitId);
    const holders = new Set(edit.layout.pieces.filter(p => p.items.includes(itemId)).map(p => p.unitId));
    boards.set(teamId, Array.from(holders, unitId => ({
      sectionId, teamId, unitId, title: original?.title ?? displayGuideName(edit.title),
      boardName: original?.boardName ?? displayGuideName(edit.name),
      boardUnitIds: [...new Set([unitId, ...ids])].slice(0, 5),
    })));
    sections.set(sectionId, boards);
  }
  return [...sections.values()].flatMap(boards => [...boards.keys()]
    .sort((a, b) => Number(!!releases[b]?.primary) - Number(!!releases[a]?.primary))
    .flatMap(id => boards.get(id)!));
}
