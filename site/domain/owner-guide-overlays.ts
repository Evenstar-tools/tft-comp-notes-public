import type { Section } from "./document";
import { sectionTeams } from "./document-flow.ts";
import type { GuideUnlockExample } from "./guide-unlock-example.ts";
import { applyOwnerStages, isOwnerStageParent, ownerStageStatus, type OwnerStageOverride } from "./owner-guide-stages.ts";
import type { Season } from "./types";
import { isArchivedRerollBoard } from "./reroll-stages.ts";

export type UnlockOverride = { source: GuideUnlockExample | null; content: GuideUnlockExample | null };
export type GuideOverlays = {
  unlock?: UnlockOverride;
  primaryTeamId?: { source: string; content: string | null };
  stages?: Record<string, OwnerStageOverride>;
  retiredSlugs?: Record<string, string>;
};

export function guidePrimaryOption(section: Section, teamId: string) {
  const teams = sectionTeams(section);
  const board = teams.find(team => team.id === teamId);
  const primary = section.primaryTeamId ?? teams[0]?.id;
  return board?.pieces.length && !isArchivedRerollBoard(section, teamId) &&
    (teamId === primary || isOwnerStageParent(section, board)) ? board : undefined;
}

function withOverlayRoster(section: Section, data: Season) {
  const snapshot = section.gameData;
  if (!snapshot) return section;
  const pieces = sectionTeams(section).flatMap(team => team.pieces.flatMap(piece => piece.alternate ? [piece, piece.alternate] : [piece]));
  const unitIds = new Set([...pieces.map(piece => piece.unitId), ...section.unlockExample?.lineups.flatMap(row => row.unitIds) ?? []]);
  const itemIds = new Set(pieces.flatMap(piece => piece.items));
  const include = <T extends { id: string }>(base: T[], catalog: T[], selected: Set<string>) => {
    const prior = new Set(base.map(entry => entry.id));
    return [...base, ...catalog.filter(entry => selected.has(entry.id) && !prior.has(entry.id))];
  };
  const units = include(snapshot.units, data.units, unitIds);
  const items = include(snapshot.items, data.items, itemIds);
  const traits = include(snapshot.traits, data.traits, new Set([...units.flatMap(unit => unit.traits),
    ...items.flatMap(item => item.traitId ?? [])]));
  return { ...section, gameData: { ...snapshot, units, items, traits } };
}

export function readGuideOverlays(section: Section, edits: GuideOverlays | undefined, data: Season) {
  const unlock = edits?.unlock;
  const source = section.unlockExample ?? null;
  const conflict = !!unlock && JSON.stringify(unlock.content) !== JSON.stringify(source) &&
    JSON.stringify(unlock.source) !== JSON.stringify(source);
  const unlockExample = unlock && !conflict ? unlock.content : source;
  let effective = section;
  const stages = Object.values(edits?.stages ?? {}).map(edit => {
    const status = ownerStageStatus(effective, edit);
    if (status === "active") effective = applyOwnerStages(effective, [edit], data);
    return { ...edit, conflict: status === "conflict", effective: status === "active" || status === "merged" };
  });
  const rosterChanged = effective !== section || unlockExample !== source;
  if (unlockExample !== source) effective = { ...effective, unlockExample: unlockExample ?? undefined };
  const primary = edits?.primaryTeamId;
  const sourcePrimary = section.ownerPrimaryTeamId ?? section.primaryTeamId ?? sectionTeams(section)[0]?.id;
  const primaryConflict = !!primary && ((primary.content !== null && !guidePrimaryOption(effective, primary.content)) ||
    (sourcePrimary !== primary.source && sourcePrimary !== primary.content));
  if (primary && !primaryConflict) effective = { ...effective, ownerPrimaryTeamId: primary.content ?? undefined };
  return {
    section: rosterChanged ? withOverlayRoster(effective, data) : effective,
    unlock: unlock && { ...unlock, conflict, effective: unlockExample },
    primary: primary && { ...primary, conflict: primaryConflict, effective: effective.ownerPrimaryTeamId ?? null },
    stages,
  };
}

export function exportGuideOverlays(section: Section, edits: GuideOverlays, data: Season) {
  const result = readGuideOverlays(section, edits, data);
  return {
    sectionId: section.id,
    ...(result.unlock && { unlockExample: result.unlock }),
    ...(result.primary && { primaryTeamId: result.primary }),
    stages: result.stages.map(({ board, parentTeamId, slug, conflict, source, effective }) => {
      const metadata = result.section.reroll?.stages.find(stage => stage.teamId === board.teamId);
      const liveTeam = sectionTeams(result.section).find(team => team.id === board.teamId);
      const stats = source && source.stats === board.stats ? result.section.webStageStats?.[board.teamId] : board.stats;
      return { teamId: board.teamId, parentTeamId, slug, source, board, conflict,
        effective: effective && liveTeam ? { team: liveTeam, stage: metadata, stats } : null };
    }),
  };
}
