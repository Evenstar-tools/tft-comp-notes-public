import { publicGuidePublication } from "@/server/publication";
import { packPublicPagePayload } from "@/server/public-page-payload";
import { traitGuideIndex } from "@/server/trait-guides";

export const dynamic = "force-dynamic";

// Guide boards for the prerendered traits page, read at request time so
// published guide changes show at once.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const guide = params.get("guide")?.slice(0, 120) || undefined;
  const team = params.get("team")?.slice(0, 120) || undefined;
  try {
    const live = await publicGuidePublication();
    if (!live) return Response.json({ error: "暂无公开攻略" }, { status: 503 });
    // Packed like the home and guide payloads: EdgeOne sends dynamic responses uncompressed.
    return Response.json({ packed: packPublicPagePayload(traitGuideIndex(live, { guide, team })) },
      { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "暂时读不到攻略棋盘" }, { status: 503 });
  }
}
