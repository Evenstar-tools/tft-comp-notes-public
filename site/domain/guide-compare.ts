import type { Section } from "./document";
import { readableSection, sectionTeams } from "./document-flow.ts";
import { boardLevel, guideBoardName, guideLink, primaryFirst } from "./guide-reading.ts";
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
export function comparisonChoices(boards: CompareBoard[], units: Map<string, Unit>, query: string, other?: CompareBoard) {
  const tokens = query.trim().toLowerCase().split(/[\s+，、,]+/).filter(Boolean);
  const used = new Set(other?.pieces.map(p => p.unitId));
  const rows = boards.filter(board => board.id !== other?.id).flatMap(board => {
    const names = [board.title, board.name, ...board.pieces.flatMap(piece => {
      const unit = units.get(piece.unitId);
      return unit ? unitSearchNames(unit) : [];
    })].map(name => name.toLowerCase());
    if (!tokens.every(term => names.some(name => name.includes(term)))) return [];
    return [{ board, shared: board.pieces.filter(p => used.has(p.unitId)).length }];
  });
  const seen = new Set<string>();
  return rows.sort((a, b) => b.shared - a.shared).filter(({ board }) => {
    if (seen.has(board.guide)) return false;
    seen.add(board.guide);
    return true;
  });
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
  return { kept, removed, added: remaining };
}
