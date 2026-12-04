import { ownerContentMutation, ownerContentTarget } from "@/domain/owner-content";
import { apiError, ApiError, assertCan, requireDatabase, requirePermission } from "@/server/access";
import { recordAudit } from "@/server/auth/audit";
import { readOwnerContent, saveOwnerContent } from "@/server/owner-content";
import { ownerContentBasePublication, publishedSnapshot } from "@/server/publication";
import { bodyLimits, readJsonBody } from "@/server/request-body";

const headers = { "Cache-Control": "no-store" };

type Target = { home: true } | { announcement: string } | { sectionId: string; teamId: string };
const contentTarget = (target: Target) => "home" in target ? "home" : "announcement" in target
  ? `announcement:${target.announcement}` : `guide:${target.sectionId}/${target.teamId}`;
const contentLabel = (target: Target) => "home" in target ? "首页推荐" : "announcement" in target ? "版本公告" : "攻略棋盘";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "draft:read");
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
    const user = await requirePermission(request, "draft:write");
    requireDatabase();
    const input = ownerContentMutation.safeParse(await readJsonBody(request, bodyLimits.owner));
    if (!input.success) throw new ApiError(400, "编辑内容或区块顺序无效");
    if (input.data.publish) assertCan(user, "publish");
    const publication = await ("announcement" in input.data.target ? publishedSnapshot() : ownerContentBasePublication());
    const saved = await saveOwnerContent(publication, input.data);
    if (input.data.publish) await recordAudit(user, "content.publish", contentTarget(input.data.target), `发布了${contentLabel(input.data.target)}的网页编辑`);
    return Response.json(saved, { headers });
  } catch (error) {
    return apiError(error, request);
  }
}
