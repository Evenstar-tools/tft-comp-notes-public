import terms from "@/.home-guides/terms.json";
import { publicGuidePublication } from "@/server/publication";
import { performSiteSearch } from "@/server/site-search";

export const dynamic = "force-static";
export const revalidate = 300;
export function generateStaticParams() { return []; }

export async function GET(_request: Request, { params }: { params: Promise<{ term: string }> }) {
  const { term } = await params;
  if (!terms.includes(term)) return Response.json({ error: "请使用普通搜索。" }, { status: 400 });
  const publication = await publicGuidePublication();
  if (!publication) throw new Error("暂无公开攻略。");
  return Response.json(await performSiteSearch(term, undefined, publication));
}
