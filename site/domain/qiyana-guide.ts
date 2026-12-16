import catalog from "../data/medley-groups.json" with { type: "json" };
import { mirrorBoard } from "./editor-arrangement.ts";
import { GUIDE_SECTION_IDS } from "./guide-identities.ts";
import type { Section } from "./document";
import type { GuideUnlockLineup } from "./guide-unlock-example";
import type { Team } from "./types";

const opening = new Map([["qiyana", 0], ["gragas", 1], ["evelynn", 14], ["kennen", 13], ["ekko", 20]]);
const flat = new Map([["qiyana", 0], ["gragas", 1], ["k-sante", 2], ["leona", 2], ["evelynn", 3], ["kennen", 4], ["ekko", 5]]);

export function hasQiyanaFormations(sectionId: string, team: Team) {
  if (sectionId !== GUIDE_SECTION_IDS.qiyanaEvelynn || team.flexSlots?.length ||
    Object.keys(team.instrumentPositions ?? {}).length) return false;
  // A published position change takes precedence. Only offer this layout for the original setup.
  const byId = new Map(team.pieces.map(p => [p.unitId, p.position]));
  if (byId.size !== team.pieces.length || ![...opening].every(([id, cell]) => byId.get(id) === cell)) return false;
  const tanks = team.pieces.filter(p => p.unitId === "k-sante" || p.unitId === "leona");
  return tanks.length === 1 && tanks[0].position === 6 &&
    team.pieces.every(p => flat.has(p.unitId) || p.position > 5);
}

// Apply the same choice to poster stages, without creating new rosters or changing the saved grid.
export function qiyanaFormation(section: Section, spread: boolean, mirrored: boolean): Section {
  if (section.id !== GUIDE_SECTION_IDS.qiyanaEvelynn || !spread && !mirrored) return section;
  function place(team: Team) {
    if (!hasQiyanaFormations(section.id, team)) return team;
    const board = spread ? { ...team, pieces: team.pieces.map(p => ({ ...p, position: flat.get(p.unitId) ?? p.position })) } : team;
    return mirrored ? mirrorBoard(board, new Map()) ?? board : board;
  }
  const teams = section.teams?.map(place);
  const team = section.team && (teams?.find(entry => entry.id === section.team?.id) ?? place(section.team));
  return { ...section, team, teams };
}

// The guide stores the carry, partner and one suggested addition. The rest identify the in-game roll.
export function qiyanaMedleyMembers(lineup: GuideUnlockLineup) {
  const group = catalog.groups.find(entry => entry.number === lineup.medleyGroup);
  if (!group || lineup.unitIds.length !== 3 || !lineup.unitIds.every(id => group.unitIds.includes(id))) return;
  return [...lineup.unitIds, ...group.unitIds.filter(id => !lineup.unitIds.includes(id))];
}
