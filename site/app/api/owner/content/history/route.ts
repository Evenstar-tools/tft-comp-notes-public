import { z } from "zod";
import { ownerContentTarget, ownerContentTargetFromQuery } from "@/domain/owner-content";
import { apiError, ApiError, requireDatabase, requirePermission } from "@/server/access";
import { readOwnerContentHistory, restoreOwnerContent } from "@/server/owner-content";
import { ownerContentBasePublication, publishedSnapshot } from "@/server/publication";
import { bodyLimits, readJsonBody } from "@/server/request-body";

const headers = { "Cache-Control": "no-store" };
const restore = z.strictObject({ target: ownerContentTarget, id: z.string().uuid(), revision: z.number().int().nonnegative() });

export async function GET(request: Request) {
  try {
    await requirePermission(request, "draft:read");
    requireDatabase();
    const parsed = ownerContentTargetFromQuery(new URL(request.url).searchParams);
    if (!parsed.success) throw new ApiError(400, "编辑目标无效");
    const publication = await ("announcement" in parsed.data ? publishedSnapshot() : ownerContentBasePublication());
    return Response.json(await readOwnerContentHistory(publication, parsed.data, new URL(request.url).searchParams), { headers });
  } catch (error) {
    return apiError(error, request);
  }
}

export async function POST(request: Request) {
  try {
    const actor = await requirePermission(request, "draft:write");
    requireDatabase();
    const parsed = restore.safeParse(await readJsonBody(request, bodyLimits.owner));
    if (!parsed.success) throw new ApiError(400, "恢复请求无效");
    const { target, id, revision } = parsed.data;
    const publication = await ("announcement" in target ? publishedSnapshot() : ownerContentBasePublication());
    return Response.json(await restoreOwnerContent(publication, target, id, revision, actor), { headers });
  } catch (error) {
    return apiError(error, request);
  }
}
