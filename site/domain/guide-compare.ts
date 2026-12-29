import type { Section } from "./document";
import { readableSection, sectionTeams } from "./document-flow.ts";
import { boardLevel, guideBoardName, guideLink, primaryFirst } from "./guide-reading.ts";
import { missingIngredients } from "./guide-equipment.ts";
import { exactGuideUnits } from "./guide-search.ts";
import { isArchivedRerollBoard } from "./reroll-stages.ts";
import { displayGuideName } from "./trait-names.mjs";
import type { BoardSetup, Piece, Team, Unit } from "./types";
import type { PlacementRating } from "./guide-placement.ts";
import { unitSearchNames } from "./unit-search.mjs";
import { sameEdition } from "./version-updates.ts";

export type ComparisonStats = Pick<PlacementRating, "games" | "topFourRate" | "winRate"> & {
  label: string; mean: number; scope?: string;
};

export type CompareBoard = BoardSetup & {
  stats?: ComparisonStats;
  guide: string; title: string; id: string; level: number; name: string; href: string;
};

export function comparisonBoards(sections: Section[], edition: string,
  statsFor?: (section: Section, teams: Team[]) => Map<string, ComparisonStats>): CompareBoard[] {
  return sections.flatMap(section => {
    if (!readableSection(section) || (section.gameData && !sameEdition(section.gameData.id, edition))) return [];
    const teams = primaryFirst(sectionTeams(section), section.ownerPrimaryTeamId ?? section.primaryTeamId)
      .filter(team => !team.guideOnly && team.pieces.length && !isArchivedRerollBoard(section, team.id));
    const stats = teams.length ? statsFor?.(section, teams) : undefined;
    return teams.map(team => ({
      guide: section.id, title: displayGuideName(section.title), id: team.id, level: boardLevel(section, team),
      name: displayGuideName(team.ownerBoardTitle || guideBoardName(team)), href: guideLink(section, team.id),
      pieces: team.pieces, flexSlots: team.flexSlots, instrumentPositions: team.instrumentPositions,
      stats: stats?.get(team.id),
    }));
  });
}

// Search on individual boards before grouping them, so a multi-hero query
// cannot accidentally pick heroes from two incompatible variants.
export function comparisonChoices(boards: CompareBoard[], units: Map<string, Unit>, query: string,
  { source, level, selectedId }: { source?: CompareBoard; level?: number; selectedId?: string } = {}) {
  const tokens = query.trim().toLowerCase().split(/[\s+＋，、,]+/).filter(Boolean);
  const roster = [...units.values()];
  const filters = tokens.map(term => {
    const ids = new Set(exactGuideUnits(roster, term).map(unit => unit.id));
    if (ids.size) return (board: CompareBoard) => board.pieces.some(piece => ids.has(piece.unitId));
    const contains = (name: string) => name.toLowerCase().includes(term);
    return (board: CompareBoard) => contains(board.title) || contains(board.name) || board.pieces.some(piece => {
      const unit = units.get(piece.unitId);
      return unit && unitSearchNames(unit).some(contains);
    });
  });
  const used = new Set(source?.pieces.map(p => p.unitId));
  const rows = boards.flatMap(board => {
    if (board.id === source?.id || (level !== undefined && board.level !== level)) return [];
    if (!filters.every(matches => matches(board))) return [];
    return [{ board, shared: board.pieces.filter(p => used.has(p.unitId)).length }];
  });
  const matches = new Map<string, (typeof rows)[number]>();
  for (const row of rows.sort((a, b) => b.shared - a.shared)) {
    // Only prefer the selected variant if it passed every search condition.
    if (!matches.has(row.board.guide) || row.board.id === selectedId) matches.set(row.board.guide, row);
  }
  return [...matches.values()];
}

// Match items across the entire roster. Moving an item to a different unit costs no extra copy.
function extraItems(board: BoardSetup, other: BoardSetup) {
  const held: Record<string, number> = {};
  for (const piece of other.pieces) for (const id of piece.items) held[id] = (held[id] ?? 0) + 1;
  return missingIngredients(board.pieces.flatMap(piece => piece.items), held);
}

export function compareRosters(before: BoardSetup, after: BoardSetup) {
  // Match copies one-to-one, preferring the same cell, then identical equipment.
  const remaining = [...after.pieces];
  const kept: { from: Piece; to: Piece; moved: boolean; gear: boolean; stars: boolean }[] = [];
  const removed: Piece[] = [];
  const items = (piece: Piece) => [...piece.items].sort().join(",");
  for (const from of before.pieces) {
    const matches = remaining.filter(piece => piece.unitId === from.unitId);
    const to = matches.find(piece => piece.position === from.position) ??
      matches.find(piece => items(piece) === items(from)) ?? matches[0];
    if (!to) {
      removed.push(from);
      continue;
    }
    remaining.splice(remaining.indexOf(to), 1);
    kept.push({ from, to, moved: from.position !== to.position, gear: items(from) !== items(to), stars: from.stars !== to.stars });
  }
  return {
    kept, removed, added: remaining,
    fewer: extraItems(before, after), more: extraItems(after, before),
  };
}
