import { conditionalGearAvailable, conditionalGearBuilds, conditionalGearSingleItems, readGearQuery } from "@/server/conditional-gear";

// Share only unfiltered, current-patch samples. Each star and view keeps
// its own cache entry. Historic windows and locked items use the live API.
export const dynamic = "force-static";
export const revalidate = 300;
export function generateStaticParams() { return []; }

export async function GET(_request: Request, { params }: {
  params: Promise<{ view: string; unit: string; stars: string }>;
}) {
  const { view, unit, stars } = await params;
  const input = new URLSearchParams({ unit, stars });
  if (view !== "top") input.set("view", view);
  const query = readGearQuery(input);
  if (!conditionalGearAvailable || !query) return Response.json({ error: "配装条件无效。" }, { status: 400 });
  const result = query.singleItems ? await conditionalGearSingleItems(query) : await conditionalGearBuilds(query);
  return Response.json(result);
}
