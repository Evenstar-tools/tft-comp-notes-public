import type { ContentBlock, Section } from "./document";
import { sectionTeams } from "./document-flow.ts";
import type { BoardSetup, Season, Team } from "./types";
import { sameEdition } from "./version-updates.ts";

export type GuideRecordingDates = { recordedAt: string; strategyUpdatedAt?: string; boards?: Record<string, string> };

function firstRecording(publishedAt?: string, repositoryAt?: string) {
  if (!publishedAt) return repositoryAt;
  if (!repositoryAt) return publishedAt;
  return Date.parse(publishedAt) <= Date.parse(repositoryAt) ? publishedAt : repositoryAt;
}

function previewBlocks(blocks: ContentBlock[]): ContentBlock[] {
  return blocks.map(({ elements: _elements, children, ...block }) =>
    children?.length ? { ...block, children: previewBlocks(children) } : block);
}

// The list only needs keys local to a read-only preview.
// Guide links keep their original section and team IDs.
function previewBoard<T extends BoardSetup>(board: T): T {
  return {
    ...board,
    pieces: board.pieces.map((piece, index) => ({
      ...piece,
      instanceId: String(index),
      ...(piece.alternate && { alternate: { ...piece.alternate, instanceId: index + "-alt" } }),
    })),
  };
}

function previewTeam(team: Team, repositoryAt?: string): Team {
  const preview = previewBoard(team);
  const recordedAt = firstRecording(team.recordedAt, repositoryAt);
  if (recordedAt) preview.recordedAt = recordedAt;
  if (team.stages?.early) preview.stages = { ...preview.stages, early: previewBoard(team.stages.early) };
  if (team.stages?.mid) preview.stages = { ...preview.stages, mid: previewBoard(team.stages.mid) };
  return preview;
}

export function homeGuidePreview(section: Section, season: Season, dates?: GuideRecordingDates): Section {
  const { gameData, team: _team, teams: _teams, blocks, ...rest } = section;
  const boards = sectionTeams(section);
  const recordedAt = firstRecording(section.recordedAt, dates?.recordedAt);
  return {
    ...rest,
    ...(recordedAt && { recordedAt }),
    ...(dates?.strategyUpdatedAt && { strategyUpdatedAt: dates.strategyUpdatedAt }),
    ...(gameData && !sameEdition(gameData.id, season.id) && { gameData }),
    ...(boards.length && { teams: boards.map(team => previewTeam(team, dates?.boards?.[team.id])) }),
    blocks: previewBlocks(blocks),
  };
}
