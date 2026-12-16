import { comparisonBoards } from "@/domain/guide-compare";
import { activeFast } from "@/server/fast-release";
import { comparisonStats } from "@/server/guide-comparison";
import { currentPatchRecommendations } from "@/server/patch-recommendations";
import { publicGuidePublication } from "@/server/publication";

export const dynamic = "force-dynamic";

// Guide detail contains one guide. Fetch only the public board fields when
// the reader explicitly opens the comparison, never full guide documents.
export async function GET() {
  const [live, fast] = await Promise.all([publicGuidePublication().catch(() => null), activeFast()]);
  const headers = { "Cache-Control": "no-store" };
  if (!live) return Response.json({ error: "暂时读不到公开棋盘" }, { status: 503, headers });
  const edition = live.season.id;
  const stats = comparisonStats(edition, currentPatchRecommendations(live)?.reviewedRollingPatch, fast?.family);
  return Response.json({ boards: comparisonBoards(live.sections, edition, stats), edition }, { headers });
}
