import { setting, apiError, ApiError, database, requirePermission } from "@/server/access";
import { recordAudit } from "@/server/auth/audit";
import { writeTeam } from "@/server/writeback";
import { readPngSize } from "@/server/png-size";
import { readSavedTeam } from "@/server/teams";
export async function POST(request: Request) {
  try {
    const user = await requirePermission(request, "publish");
    if (process.env.FEISHU_WRITEBACK_ENABLED !== "true")
      throw new ApiError(503, "站主尚未启用飞书写回");
    if (await setting("edgeone_import_mode") === "public-only")
      throw new ApiError(409, "当前仅恢复公开阵容。导入旧站完整图文绑定后可写回飞书。");
    const form = await request.formData();
    const image = form.get("image"),
      teamId = form.get("teamId"),
      sectionId = form.get("sectionId"),
      revision = Number(form.get("revision"));
    if (
      !(image instanceof Blob) ||
      image.type !== "image/png" ||
      image.size > 5 * 1024 * 1024 ||
      image.size < 8 ||
      typeof teamId !== "string" ||
      typeof sectionId !== "string"
    )
      throw new ApiError(400, "请选择章节并提供 5 MB 以内的阵容 PNG 图片");
    const size = await readPngSize(image);
    if (!size) throw new ApiError(400, "图片格式不正确");
    const row = await database()
      .prepare("SELECT body,revision FROM teams WHERE id=? AND owner_id=?")
      .bind(teamId, user.userId)
      .first<{ body: string; revision: number }>();
    if (!row || row.revision !== revision)
      throw new ApiError(409, "请先保存当前阵容，再更新飞书");
    const result = await writeTeam(readSavedTeam(row), sectionId, image, size);
    await recordAudit(user, "feishu.writeback", `section:${sectionId}`, "把排阵写回了飞书文档");
    return Response.json(result);
  } catch (error) {
    return apiError(error, request);
  }
}
