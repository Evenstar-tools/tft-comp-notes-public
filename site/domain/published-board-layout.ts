import type { Publication, Section } from "./document";
import { sectionTeams } from "./document-flow.ts";
import { guideBoardMoves } from "./guide-identities.ts";
import type { BoardSetup, Piece, PieceLoadout, Season, Team } from "./types";
import { sameEdition } from "./version-updates.ts";
import { markPublishedBoardQueryScope } from "./owner-board-query.ts";

export type BoardLayout = {
  pieces: Pick<Piece, "instanceId" | "unitId" | "position">[];
  instrumentPositions?: BoardSetup["instrumentPositions"];
};

export type PublishedBoardLayout = {
  sectionId: string;
  teamId: string;
  source: BoardLayout;
  layout: BoardLayout;
};

export type PublishedBoardContent = BoardSetup & Pick<Team, "conditions" | "guideConditions">;
export type BoardPublishResult = { publicationId: string; team: Team } | { warning: string };

export type PublishedBoardEdit = {
  sectionId: string;
  teamId: string;
  source: PublishedBoardContent;
  content: PublishedBoardContent;
};

export type PublishedBoardOverride = PublishedBoardEdit & { edition: string };

export function rekeyMovedBoardEdits<T extends { sectionId: string; teamId: string; edition?: string }>(
  sections: Pick<Section, "id">[], edits: T[] | undefined,
) {
  return edits?.flatMap(edit => {
    const move = guideBoardMoves.find(move => move.from === edit.sectionId && move.teamIds.some(id => id === edit.teamId));
    if (!move || !sections.some(section => section.id === move.to)) return [edit];
    const current = edits.some(other => other.sectionId === move.to && other.teamId === edit.teamId && other.edition === edit.edition);
    return current ? [] : [{ ...edit, sectionId: move.to }];
  });
}

function loadout({ instanceId, unitId, stars, items }: PieceLoadout): PieceLoadout {
  return { instanceId, unitId, stars, items };
}

export function publishedBoardContent({ pieces, instrumentPositions, conditions, guideConditions }: PublishedBoardContent): PublishedBoardContent {
  return {
    pieces: pieces.map(piece => ({
      ...loadout(piece), position: piece.position, alternate: piece.alternate && loadout(piece.alternate),
    })).sort((a, b) => a.position - b.position),
    instrumentPositions: Object.keys(instrumentPositions ?? {}).length ? instrumentPositions : undefined,
    conditions, ...(guideConditions !== undefined && { guideConditions }),
  };
}

export function boardContentVersion(board: PublishedBoardContent): string {
  return JSON.stringify(publishedBoardContent(board));
}

export function publishedBoardEdits(sections: Section[], edits?: PublishedBoardEdit[], renderedSections?: Section[]) {
  return (edits ?? []).filter(({ sectionId, teamId, source }) => {
    const section = sections.find(entry => entry.id === sectionId);
    if (!section) return false;
    const original = sectionTeams(section).find(entry => entry.id === teamId);
    const generated = !original && renderedSections?.find(entry => entry.id === sectionId && entry.reroll?.added.includes(teamId));
    const team = original ?? (generated && sectionTeams(generated).find(entry => entry.id === teamId));
    return team && JSON.stringify(publishedBoardContent(team)) === JSON.stringify(source);
  });
}

export function applyPublishedBoardEdits(source: Publication, rendered: Publication): Publication {
  const edits = publishedBoardEdits(source.sections, source.boardEdits, rendered.sections);
  if (!edits.length) return rendered;
  return {
    ...rendered,
    sections: rendered.sections.map(section => {
      const byTeam = new Map(edits.filter(edit => edit.sectionId === section.id).map(edit => [edit.teamId, edit.content]));
      if (!byTeam.size) return section;
      const replace = (team: Team) => {
        const content = byTeam.get(team.id);
        return content ? { ...team, ...content, instrumentPositions: content.instrumentPositions, conditions: content.conditions } : team;
      };
      return { ...section, team: section.team && replace(section.team), teams: section.teams?.map(replace) };
    }),
  };
}

export function boardLayout({ pieces, instrumentPositions }: BoardSetup): BoardLayout {
  return {
    pieces: pieces.map(({ instanceId, unitId, position }) => ({ instanceId, unitId, position }))
      .sort((left, right) => left.instanceId.localeCompare(right.instanceId)),
    ...(Object.keys(instrumentPositions ?? {}).length ? { instrumentPositions } : {}),
  };
}

const instrumentNames = ["maracas", "rainstick", "infernalIdol"] as const;

export function sameBoardLayout(left: BoardLayout, right: BoardLayout) {
  return left.pieces.length === right.pieces.length &&
    left.pieces.every((piece, index) => {
      const other = right.pieces[index];
      return piece.instanceId === other.instanceId && piece.unitId === other.unitId && piece.position === other.position;
    }) && instrumentNames.every(id => left.instrumentPositions?.[id] === right.instrumentPositions?.[id]);
}

export function applyBoardLayout(team: Team, layout: BoardLayout): Team {
  const positions = new Map(layout.pieces.map(piece => [piece.instanceId, piece]));
  if (positions.size !== team.pieces.length || team.pieces.some(piece => positions.get(piece.instanceId)?.unitId !== piece.unitId)) return team;
  const result = {
    ...team,
    pieces: team.pieces.map(piece => ({ ...piece, position: positions.get(piece.instanceId)!.position })),
  };
  if (layout.instrumentPositions) result.instrumentPositions = layout.instrumentPositions;
  else delete result.instrumentPositions;
  return result;
}

export function publishedBoardLayouts(sections: Section[], layouts?: PublishedBoardLayout[]) {
  return (layouts ?? []).filter(({ sectionId, teamId, source }) => {
    const section = sections.find(entry => entry.id === sectionId);
    const board = section && sectionTeams(section).find(team => team.id === teamId);
    return board && sameBoardLayout(source, boardLayout(board));
  });
}

export function applyPublishedBoardLayouts(source: Publication, rendered: Publication): Publication {
  const layouts = publishedBoardLayouts(source.sections, source.boardLayouts);
  if (!layouts.length) return rendered;
  return {
    ...rendered,
    sections: rendered.sections.map(section => {
      const edits = layouts.filter(entry => entry.sectionId === section.id);
      if (!edits.length) return section;
      const replace = (team: Team) => {
        const edit = edits.find(entry => entry.teamId === team.id);
        return edit ? applyBoardLayout(team, edit.layout) : team;
      };
      return { ...section, team: section.team && replace(section.team), teams: section.teams?.map(replace) };
    }),
  };
}

export function mergePublishedBoardContent(source: PublishedBoardContent, owner: PublishedBoardContent, current: PublishedBoardContent) {
  let conflict = false;
  function merge<T>(before: T, published: T, deployed: T): T {
    if (JSON.stringify(before) === JSON.stringify(published)) return deployed;
    if (JSON.stringify(before) !== JSON.stringify(deployed) && JSON.stringify(published) !== JSON.stringify(deployed)) {
      conflict = true;
    }
    return published;
  }
  const byId = (board: PublishedBoardContent) => new Map(publishedBoardContent(board).pieces.map(piece => [piece.instanceId, piece]));
  const original = byId(source), published = byId(owner), deployed = byId(current);
  const pieceIds = new Set([...original.keys(), ...published.keys(), ...deployed.keys()]);
  const pieces = [...pieceIds].flatMap(id => {
    const base = original.get(id), edit = published.get(id), next = deployed.get(id);
    // Star, gear and position changes on the same piece can be combined. A replacement
    // keeps its loadout intact instead of inheriting fields from the removed piece.
    const piece = base && edit && next && base.unitId === edit.unitId && base.unitId === next.unitId ? {
      ...base,
      position: merge(base.position, edit.position, next.position),
      stars: merge(base.stars, edit.stars, next.stars),
      items: merge(base.items, edit.items, next.items),
      alternate: merge(base.alternate, edit.alternate, next.alternate),
    } : merge(base, edit, next);
    return piece ? [piece] : [];
  });
  const instrumentPositions: NonNullable<BoardSetup["instrumentPositions"]> = {};
  for (const key of instrumentNames) {
    const position = merge(source.instrumentPositions?.[key], owner.instrumentPositions?.[key], current.instrumentPositions?.[key]);
    if (position !== undefined) instrumentPositions[key] = position;
  }
  const conditions = merge(source.conditions, owner.conditions, current.conditions);
  const guideConditions = merge(source.guideConditions, owner.guideConditions, current.guideConditions);
  const occupied = [...pieces.map(piece => piece.position), ...Object.values(instrumentPositions)];
  if (conflict || !pieces.length || new Set(occupied).size !== occupied.length) return null;
  return publishedBoardContent({ pieces, instrumentPositions, conditions, guideConditions });
}

function validPublishedLoadout(content: PublishedBoardContent, data: Season) {
  return content.pieces.every(piece => [piece, piece.alternate].every(loadout => !loadout ||
    (!Array.isArray(data.units) || data.units.some(unit => unit.id === loadout.unitId)) &&
    (!Array.isArray(data.items) || loadout.items.every(id => data.items.some(item => item.id === id)))));
}

export function applyBoardOverrides(publication: Publication): Publication {
  if (!publication.boardOverrides?.length) return publication;
  const overrides = publication.boardOverrides;
  return {
    ...publication,
    sections: publication.sections.map(section => {
      const edition = section.gameData?.id ?? publication.season.id;
      const boards = new Map(overrides.filter(edit => edit.sectionId === section.id && sameEdition(edit.edition, edition))
        .map(edit => [edit.teamId, edit]));
      if (!boards.size) return section;
      const data = section.gameData ?? publication.season;
      const applied = new Set<string>();
      const replace = (team: Team) => {
        const edit = boards.get(team.id);
        if (!edit) return team;
        const current = publishedBoardContent(team);
        const merged = boardContentVersion(current) === boardContentVersion(edit.source) ? edit.content
          : mergePublishedBoardContent(edit.source, edit.content, current);
        if (!merged || !validPublishedLoadout(merged, data)) return { ...team, boardOverrideConflict: true as const };
        applied.add(team.id);
        return { ...team, ...merged, instrumentPositions: merged.instrumentPositions, conditions: merged.conditions };
      };
      const updated = { ...section, team: section.team && replace(section.team), teams: section.teams?.map(replace) };
      return applied.size ? markPublishedBoardQueryScope(section, updated, data, applied) : updated;
    }),
  };
}
