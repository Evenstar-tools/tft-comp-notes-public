import { ownerContentMutation, ownerContentTarget } from "@/domain/owner-content";
import { apiError, ApiError, requireDatabase, requireOwner } from "@/server/access";
import { readOwnerContent, saveOwnerContent } from "@/server/owner-content";
import { ownerContentBasePublication, publishedSnapshot } from "@/server/publication";
import { bodyLimits, readJsonBody } from "@/server/request-body";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  try {
    await requireOwner(request);
    requireDatabase();
    const params = new URL(request.url).searchParams;
    const target = ownerContentTarget.safeParse(params.has("announcement") ? { announcement: params.get("announcement") } : params.get("home") === "1" ? { home: true } : {
      sectionId: params.get("section"), teamId: params.get("team"),
    });
    if (!target.success) throw new ApiError(400, "编辑目标无效");
    const publication = await ("announcement" in target.data ? publishedSnapshot() : ownerContentBasePublication());
    return Response.json(await readOwnerContent(publication, target.data), { headers });
  } catch (error) {
    return apiError(error, request);
  }
}

export async function PUT(request: Request) {
  try {
    await requireOwner(request);
    requireDatabase();
    const input = ownerContentMutation.safeParse(await readJsonBody(request, bodyLimits.owner));
    if (!input.success) throw new ApiError(400, "编辑内容或区块顺序无效");
    const publication = await ("announcement" in input.data.target ? publishedSnapshot() : ownerContentBasePublication());
    return Response.json(await saveOwnerContent(publication, input.data), { headers });
  } catch (error) {
    return apiError(error, request);
  }
}
