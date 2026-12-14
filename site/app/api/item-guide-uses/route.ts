import { itemMap } from "@/data";
import { readableSection, sectionTeams } from "@/domain/document-flow";
import type { ItemGuideUse } from "@/domain/gear-library";
import { guideBoardName, primaryFirst } from "@/domain/guide-reading";
import { displayGuideName } from "@/domain/trait-names.mjs";
import { packPublicPagePayload } from "@/server/public-page-payload";
import { publicGuidePublication } from "@/server/publication";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const itemId = params.get("item");
  if (!itemId || !itemMap.has(itemId)) return Response.json({ error: "找不到该装备。" }, { status: 400 });

  try {
    const live = await publicGuidePublication();
    if (!live) return Response.json({ error: "暂无公开攻略。" }, { status: 503 });
    const uses: ItemGuideUse[] = [];
    for (const section of live.sections.filter(readableSection)) {
      const title = displayGuideName(section.title);
      for (const team of primaryFirst(sectionTeams(section), section.primaryTeamId)) {
        const holders = new Set(team.pieces.filter(piece => piece.items.includes(itemId)).map(piece => piece.unitId));
        if (!holders.size) continue;
        const boardName = displayGuideName(guideBoardName(team));
        const unitIds = team.pieces.map(piece => piece.unitId);
        for (const unitId of holders) {
          uses.push({ sectionId: section.id, teamId: team.id, title, boardName, unitId,
            boardUnitIds: [...new Set([unitId, ...unitIds])].slice(0, 5) });
        }
      }
    }
    // Old tabs still expect the original JSON. Keep small lists in plain form.
    const result = params.get("packed") === "1" && uses.length > 2 ? { packed: packPublicPagePayload(uses) } : { uses };
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "暂时无法读取实戴阵容。" }, { status: 503 });
  }
}
