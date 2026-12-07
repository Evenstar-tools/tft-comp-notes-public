import type { Section } from "./document";
import { boardLevel, guideBoardKind } from "./guide-reading.ts";
import type { Team } from "./types";

export function latestGuideActivity(section: Section, boards: Team[]) {
  const publishedAt = Date.parse(section.recordedAt ?? "");
  if (!Number.isFinite(publishedAt) || !boards.length) return undefined;

  const strategyAt = Date.parse(section.strategyUpdatedAt ?? "");
  let at = strategyAt > publishedAt ? strategyAt : publishedAt;
  let branch: Team | undefined;
  const primary = boards[0];
  for (const board of boards) {
    const recordedAt = Date.parse(board.recordedAt ?? "");
    if (!(recordedAt > publishedAt) || recordedAt < at) continue;
    // Web guides store same-level alternatives in the stage list as well.
    const webAlternative = section.statsTeamIds && boardLevel(section, board) === boardLevel(section, primary);
    if ((webAlternative || guideBoardKind(section, board, primary) !== "过渡") &&
      (recordedAt > at || (branch && board.id < branch.id))) {
      branch = board;
      at = recordedAt;
    }
  }
  return { at, branch };
}
