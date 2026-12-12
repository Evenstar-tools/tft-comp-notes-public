import currentPatch from "@/data/current-patch.json";
import { guideCatalog } from "@/domain/guide-catalog";
import { publicGuidePublication } from "@/server/publication";

export const dynamic = "force-dynamic";
export async function GET() {
  const live = await publicGuidePublication().catch(() => undefined);
  if (live === undefined) return Response.json({ error: "暂时读不到公开攻略，请稍后重试。" },
    { status: 503, headers: { "Cache-Control": "no-store", "Retry-After": "5" } });
  if (!live) return Response.json({ error:"暂无公开攻略" }, {status:503});
  return Response.json({ seasonId:live.season.id, build:currentPatch.build, publishedAt:live.publishedAt, boards:guideCatalog(live.sections, live.season) },
    { headers: { "Cache-Control": "no-store" } });
}
