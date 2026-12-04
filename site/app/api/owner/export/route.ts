import currentPatch from "@/data/current-patch.json";
import { sectionTeams } from "@/domain/document-flow";
import { publishedBoardContent } from "@/domain/published-board-layout";
import { apiError, requireDatabase, requirePermission } from "@/server/access";
import { exportPublishedOwnerEdits } from "@/server/owner-content";
import { ownerContentBasePublication } from "@/server/publication";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "export");
    requireDatabase();
    const publication = await ownerContentBasePublication();
    const sections = new Map(publication.sections.map(section => [section.id, section]));
    const boards = (publication.boardOverrides ?? []).map(edit => {
      const section = sections.get(edit.sectionId);
      const team = section && sectionTeams(section).find(board => board.id === edit.teamId);
      return { ...edit, effective: team ? publishedBoardContent(team) : null,
        ...(team?.boardOverrideConflict && { conflict: true }) };
    });
    const content = await exportPublishedOwnerEdits(publication);
    return Response.json({
      schemaVersion: 1, publicationId: publication.id, seasonId: publication.season.id,
      build: currentPatch.build, publishedAt: publication.publishedAt, boards, content,
      // Guides written on the site, for the release thread to add to the repository.
      webGuides: publication.webGuides ?? [],
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return apiError(error, request);
  }
}
