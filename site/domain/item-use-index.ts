import type { Publication } from "./document";
import { readableSection, sectionTeams } from "./document-flow";
import type { ItemGuideUse } from "./gear-library";
import { guideBoardName, primaryFirst } from "./guide-reading";
import { displayGuideName } from "./trait-names.mjs";

export function itemUseIndex(live: Pick<Publication, "sections">) {
  const index = new Map<string, ItemGuideUse[]>();
  for (const section of live.sections.filter(readableSection)) {
    const title = displayGuideName(section.title);
    for (const team of primaryFirst(sectionTeams(section), section.primaryTeamId)) {
      const seen = new Map<string, Set<string>>();
      const boardName = displayGuideName(guideBoardName(team));
      const unitIds = team.pieces.map(piece => piece.unitId);
      for (const { unitId, items } of team.pieces) {
        for (const id of items) {
          const holders = seen.get(id) ?? new Set<string>();
          if (holders.has(unitId)) continue;
          seen.set(id, holders.add(unitId));
          const uses = index.get(id) ?? [];
          uses.push({ sectionId: section.id, teamId: team.id, title, boardName, unitId,
            boardUnitIds: [...new Set([unitId, ...unitIds])].slice(0, 5) });
          index.set(id, uses);
        }
      }
    }
  }
  return index;
}
