import { unitMap } from "@/data";
import { heroGuideIndex } from "@/domain/hero-guides";
import { publicGuidePublication } from "@/server/publication";

export const dynamic = "force-dynamic";

// Related guides for one hero. The hero page is prerendered and asks for this
// only when a hero profile is open, so published guide changes show at once.
export async function GET(request: Request) {
  const unit = new URL(request.url).searchParams.get("unit") ?? "";
  if (!unitMap.has(unit)) return Response.json({ error: "找不到该英雄。" }, { status: 400 });
  try {
    const live = await publicGuidePublication();
    if (!live) return Response.json({ error: "暂无公开攻略" }, { status: 503 });
    return Response.json({ guides: heroGuideIndex(live.sections, live.season)[unit] ?? [] },
      { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "暂时读不到相关阵容" }, { status: 503 });
  }
}
