import type { Section } from "./document";
import { sectionTeams } from "./document-flow.ts";
import { boardPopulation } from "./team.ts";
import type { Team } from "./types";

export function rerollEntryTeamId(section: Section, teamId: string) {
  const { reroll } = section;
  if (teamId === section.ownerPrimaryTeamId) return teamId;
  if (teamId === (section.primaryTeamId ?? sectionTeams(section)[0]?.id)) return reroll?.entryTeamId;
  return reroll?.stages.find(stage => stage.entry && stage.parentTeamId === teamId)?.teamId;
}

export function authoredDirectoryRoutes(section: Section) {
  return section.reroll?.stages.filter(stage => stage.directoryTitle) ?? [];
}

export function authoredDirectoryRoute(section: Section, teamId: string) {
  const routes = authoredDirectoryRoutes(section);
  const stage = section.reroll?.stages.find(stage => stage.teamId === teamId && stage.boardRole !== "variant");
  return routes.find(route => route.teamId === teamId) ?? routes.find(route => route.teamId === stage?.parentTeamId);
}

export function isArchivedRerollBoard(section: Section, teamId: string) {
  return section.reroll?.stages.some(stage => stage.teamId === teamId && stage.archived) ?? false;
}

export function foldedGuideBoards(section: Section, teams: Team[]) {
  return (section.reroll?.stages ?? []).flatMap(stage => {
    if (!stage.folded || stage.teamId === section.ownerPrimaryTeamId) return [];
    const board = teams.find(team => team.id === stage.teamId);
    const parent = teams.find(team => team.id === stage.parentTeamId);
    return board && parent && board !== parent ? [{ board, parent }] : [];
  });
}

export function rerollHeadingTeam(section: Section, team: Team) {
  const stage = section.reroll?.stages.find(entry => entry.teamId === team.id);
  if (!stage || stage.boardRole === "variant") return team;
  const final = rerollRoute(section, team)?.final;
  if (!final || final.id === team.id) return team;
  // When two stages point to each other, each keeps the selected board's title.
  const parent = rerollRoute(section, final)?.final;
  if (parent?.id === team.id) return team;
  // A same-level swap uses the guide title, not the label of the board it replaces.
  if (parent && parent.id === section.primaryTeamId && final.id !== parent.id &&
      section.reroll?.stages.some(entry => entry.teamId === final.id && entry.boardRole === "stage") &&
      boardPopulation(team) === boardPopulation(final)) return parent;
  return final;
}

export function rerollRoute(section: Section, current: Team) {
  const guide = section.reroll;
  if (!guide) return;
  const teams = sectionTeams(section);
  const primary = teams.find(team => team.id === section.primaryTeamId) ?? teams[0];
  const selected = guide.stages.find(stage => stage.teamId === current.id);
  if (selected?.archived || selected?.folded) return { stages: [], variants: [], final: current };
  const hasOwnStages = selected?.boardRole === "variant" && guide.stages.some(stage =>
    !stage.archived && stage.parentTeamId === current.id && stage.boardRole !== "variant");
  const finalId = selected && !hasOwnStages && current.id !== section.ownerPrimaryTeamId
    ? selected.parentTeamId ?? primary?.id : current.id;
  const final = teams.find(team => team.id === finalId) ?? current;
  const branch = guide.stages.filter(stage => !stage.archived && !stage.folded && (stage.parentTeamId ?? primary?.id) === final.id)
    .flatMap(stage => {
      const team = teams.find(entry => entry.id === stage.teamId);
      return team ? [{ ...stage, team }] : [];
    });
  // A shared link can still select the older copy of a consolidated stage.
  const variants = branch.filter(stage => stage.boardRole === "variant");
  const stages = branch.filter(stage => stage.boardRole !== "variant" &&
    stage.teamId !== selected?.equivalentStageId &&
    (stage.teamId === current.id || !branch.some(other => other.teamId === stage.equivalentStageId)));
  return { stages, variants, final };
}
