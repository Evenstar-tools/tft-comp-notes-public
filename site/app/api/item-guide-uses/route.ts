import { itemMap } from "@/data";
import { publicItemGuideUses } from "@/server/item-guide-uses";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const itemId = params.get("item");
  if (!itemId || !itemMap.has(itemId)) return Response.json({ error: "找不到该装备。" }, { status: 400 });

  try {
    const result = await publicItemGuideUses(itemId, params.get("packed") === "1");
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return Response.json({ error: "暂时无法读取实戴阵容。" }, { status: 503 });
  }
}
