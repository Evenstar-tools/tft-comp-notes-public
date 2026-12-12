import { performSiteSearch } from "@/server/site-search";
import { searchQueryLimit } from "@/domain/site-search";
import { searchInput } from "@/server/search-request";
import { ApiError } from "@/server/access";
import { bodyLimits, readJsonBody } from "@/server/request-body";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const result = await performSiteSearch(params.get("q") ?? "", params.get("exclude") ?? undefined, undefined,
    { includeSeven: params.get("seven") === "1" });
  return Response.json(result, { headers });
}

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await readJsonBody(request, bodyLimits.search);
  } catch (error) {
    if (error instanceof ApiError) return Response.json({ error: error.message }, { status: error.status, headers });
    throw error;
  }
  const parsed = searchInput.safeParse(body);
  if (!parsed.success) return Response.json({ error: `请输入 ${searchQueryLimit} 字以内的搜索内容和有效的筛选条件。` }, { status: 400, headers });
  const { query, context, exclude, includeSeven } = parsed.data;
  const result = await performSiteSearch(query, exclude, undefined, { previous: context, includeSeven });
  return Response.json(result, { headers });
}
