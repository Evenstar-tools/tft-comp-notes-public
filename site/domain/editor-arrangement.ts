import { copyBoard } from "./roster-import.ts";
import { readTeamStage } from "./team-stages.ts";
import type { BoardInstrumentId, BoardStage, Team } from "./types";

export type FormationMove = "left" | "right" | "mirror";

// Work from the displayed instrument positions, including automatically placed
// instruments. A shift cannot wrap onto another row or partially move a group.
export function arrangeRows(
  team: Team,
  instruments: ReadonlyMap<number, { id: BoardInstrumentId }>,
  rows: readonly number[],
  move: FormationMove,
): Team | null {
  function target(position: number) {
    if (!rows.includes(Math.floor(position / 7))) return position;
    if (move === "mirror") return position + 6 - 2 * (position % 7);
    return position + (move === "left" ? -1 : 1);
  }
  const cells = [...team.pieces.map(piece => piece.position), ...instruments.keys()];
  if (!cells.some(cell => target(cell) !== cell) ||
      cells.some(cell => Math.floor(target(cell) / 7) !== Math.floor(cell / 7))) return null;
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
