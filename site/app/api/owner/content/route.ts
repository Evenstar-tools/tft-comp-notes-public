import { revalidatePublicReads } from "@/server/revalidate-public";
import { ownerContentMutation, ownerContentTargetFromQuery } from "@/domain/owner-content";
import { apiError, ApiError, assertCan, requireDatabase, requirePermission } from "@/server/access";
import { recordAudit } from "@/server/auth/audit";
import { ownerContentAuditTarget, ownerContentLabel, readOwnerContent, saveOwnerContent } from "@/server/owner-content";
import { ownerContentBasePublication, publishedSnapshot } from "@/server/publication";
import { bodyLimits, readJsonBody } from "@/server/request-body";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request) {
  try {
    await requirePermission(request, "draft:read");
    requireDatabase();
    const target = ownerContentTargetFromQuery(new URL(request.url).searchParams);
    if (!target.success) throw new ApiError(400, "编辑目标无效");
    const publication = await ("announcement" in target.data ? publishedSnapshot() : ownerContentBasePublication());
    return Response.json(await readOwnerContent(publication, target.data), { headers });
  } catch (error) {
    return apiError(error, request);
  }
}

export async function PUT(request: Request) {
  try {
    const user = await requirePermission(request, "draft:write");
    requireDatabase();
    const input = ownerContentMutation.safeParse(await readJsonBody(request, bodyLimits.owner));
    if (!input.success) throw new ApiError(400, "编辑内容或区块顺序无效");
    if (input.data.publish) assertCan(user, "publish");
    const publication = await ("announcement" in input.data.target ? publishedSnapshot() : ownerContentBasePublication());
    const saved = await saveOwnerContent(publication, input.data, user);
    if (input.data.publish) revalidatePublicReads();
    const target = ownerContentAuditTarget(input.data.target);
    const label = ownerContentLabel(input.data.target);
    if (input.data.publish) await recordAudit(user, "content.publish", target, `发布了${label}的网页编辑`);
    else await recordAudit(user, "content.draft", target, `保存了${label}的草稿`, Date.now(), 10 * 60_000);
    return Response.json(saved, { headers });
  } catch (error) {
    return apiError(error, request);
  }
}
