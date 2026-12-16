import { itemMap } from "@/data";
import { publicItemGuideUses } from "@/server/item-guide-uses";

export const dynamic = "force-static";
export const revalidate = 300;

// Generate on first read, never from a build worker's repository-only copy.
export function generateStaticParams() { return []; }

export async function GET(_request: Request, { params }: { params: Promise<{ item: string }> }) {
  const { item } = await params;
  if (!itemMap.has(item)) return Response.json({ error: "找不到该装备。" }, { status: 400 });
  // Throw on a failed read so an empty or partial publication is never stored.
  return Response.json(await publicItemGuideUses(item, true));
}
