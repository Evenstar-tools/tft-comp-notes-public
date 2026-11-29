import type { Publication, Section } from "./document";
import { sectionChanges, sectionTeams } from "./document-flow.ts";
import { guideBoardName } from "./guide-reading.ts";
import { publishedBoardContent } from "./published-board-layout.ts";
import { sourceSectionTitle } from "./source-category-display.ts";
import type { Team } from "./types";

export interface WebEditEntry {
  title: string;
  board?: string;
  fields: string[];
  href?: string;
  details?: string[];
  unavailable?: string;
}

export interface SnapshotChange {
  id: string;
  name: string;
  changes: string[];
  boards: { id: string; name: string; change: string }[];
}

export interface RestorePreview {
  currentId: string;
  snapshotId: string;
  sections: SnapshotChange[];
  webEdits: WebEditEntry[];
}

function boardVersion(team: Team) {
  return JSON.stringify([team.name, team.webTitle, team.notes, team.category, team.boardRole, team.sourceGuide,
    publishedBoardContent(team), team.mainStage, team.stages, team.publishedRosterChanged, team.publishedRosterNeedsReview]);
}

function chapterFields(section: Section) {
  return { ...section, team: undefined, teams: [], primaryTeamId: section.primaryTeamId ?? section.team?.id };
}

export function snapshotChanges(current: Publication, target: Publication): SnapshotChange[] {
  const before = new Map(current.sections.map(section => [section.id, section]));
  const after = new Map(target.sections.map(section => [section.id, section]));
  const currentOrder = current.sections.filter(section => after.has(section.id)).map(section => section.id);
  const targetOrder = target.sections.filter(section => before.has(section.id)).map(section => section.id);
  const moved = new Set(targetOrder.filter((id, index) => currentOrder[index] !== id));

  return [...new Set([...after.keys(), ...before.keys()])].flatMap(id => {
    const previous = before.get(id);
    const next = after.get(id);
    const changes = !next ? ["将移除章节"] : !previous ? ["将恢复章节"] : sectionChanges(chapterFields(next), chapterFields(previous));
    if (moved.has(id)) changes.push("章节顺序");
    if (next && previous && JSON.stringify(next.reroll) !== JSON.stringify(previous.reroll)) changes.push("阵容路线");
    const boardsById = (section?: Section) => new Map((section ? sectionTeams(section) : []).map(team => [team.id, team]));
    const oldBoards = boardsById(previous);
    const newBoards = boardsById(next);
    const boards = [...new Set([...newBoards.keys(), ...oldBoards.keys()])].flatMap(teamId => {
      const oldBoard = oldBoards.get(teamId);
      const newBoard = newBoards.get(teamId);
      const change = !newBoard ? "将移除" : !oldBoard ? "将恢复" : boardVersion(oldBoard) !== boardVersion(newBoard) ? "将更新" : "";
      const team = (newBoard ?? oldBoard)!;
      return change ? [{ id: teamId, name: guideBoardName(team) || team.name, change }] : [];
    });
    return changes.length || boards.length ? [{ id, name: sourceSectionTitle((next ?? previous)!), changes, boards }] : [];
  });
}
