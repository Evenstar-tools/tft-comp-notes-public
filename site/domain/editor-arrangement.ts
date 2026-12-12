import { copyBoard } from "./roster-import.ts";
import { readTeamStage } from "./team-stages.ts";
import type { BoardInstrumentId, BoardStage, Team } from "./types";

// Mirror the displayed instruments too, including the automatically placed ones.
export function mirrorBoard(
  team: Team,
  instruments: ReadonlyMap<number, { id: BoardInstrumentId }>,
): Team | null {
  const target = (cell: number) => cell + 6 - 2 * (cell % 7);
  const cells = [...team.pieces.map(piece => piece.position), ...instruments.keys()];
  if (!cells.some(cell => target(cell) !== cell)) return null;
  const pieces = team.pieces.map(piece => ({ ...piece, position: target(piece.position) }));
  const instrumentPositions = { ...team.instrumentPositions };
  for (const [cell, { id }] of instruments) {
    if (target(cell) !== cell) instrumentPositions[id] = target(cell);
  }
  return { ...team, pieces, instrumentPositions: Object.keys(instrumentPositions).length ? instrumentPositions : undefined };
}

export function copyStageInto(team: Team, draft: Team, from: BoardStage): Team {
  const source = readTeamStage(draft, from);
  if (!source.pieces.length) return team;
  const copy = copyBoard(source);
  return { ...team, pieces: copy.pieces, instrumentPositions: copy.instrumentPositions };
}
