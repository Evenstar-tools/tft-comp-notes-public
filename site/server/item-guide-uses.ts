import { readableSection, sectionTeams } from "@/domain/document-flow";
import type { ItemGuideUse } from "@/domain/gear-library";
import { guideBoardName, primaryFirst } from "@/domain/guide-reading";
import { displayGuideName } from "@/domain/trait-names.mjs";
import { packPublicPagePayload } from "@/server/public-page-payload";
import { publicGuidePublication } from "@/server/publication";

type Published = NonNullable<Awaited<ReturnType<typeof publicGuidePublication>>>;
const indexes = new WeakMap<Published, Map<string, ItemGuideUse[]>>();

function byItem(live: Published) {
  const previous = indexes.get(live);
  if (previous) return previous;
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
  indexes.set(live, index);
  return index;
}

export async function publicItemGuideUses(itemId: string, packed: boolean) {
  const live = await publicGuidePublication();
  if (!live) throw new Error("暂无公开攻略。");
  const uses = byItem(live).get(itemId) ?? [];
  return packed && uses.length > 2 ? { packed: packPublicPagePayload(uses) } : { uses };
}
