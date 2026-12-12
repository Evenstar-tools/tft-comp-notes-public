import { setting, apiError, ApiError, database, requirePermission } from "@/server/access";
import { recordAudit } from "@/server/auth/audit";
import { writeTeam } from "@/server/writeback";
import { readPngSize } from "@/server/png-size";
import { readSavedTeam } from "@/server/teams";
import { mediaStore } from "@/server/runtime-media";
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
    const team = readSavedTeam(row);
    if (!sectionId || team.sectionId !== sectionId) throw new ApiError(409, "章节已变化，请先保存所选章节");
    // Fail before inserting any blocks if the active backend cannot cache this poster.
    const limit = mediaStore().maxObjectBytes;
    if (limit && image.size > limit)
      throw new ApiError(413, `图片超过当前存储上限 ${limit / 1024 / 1024} MiB，请精简一图流后再写回`);
    const result = await writeTeam(team, sectionId, image, size, user.userId);
    await recordAudit(user, "feishu.writeback", `section:${sectionId}`, "把排阵写回了飞书文档");
    return Response.json(result);
  } catch (error) {
    return apiError(error, request);
  }
}
