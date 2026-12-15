import { revalidatePublicReads } from "@/server/revalidate-public";
import { z } from "zod";
import { webGuideInput } from "@/domain/web-guide";
import { ApiError, apiError, assertCan, requireDatabase, requirePermission } from "@/server/access";
import { bodyLimits, readJsonBody } from "@/server/request-body";
import { deleteWebGuide, freeWebGuideSlug, listWebGuides, publishWebGuide, readWebGuide, readWebGuideHistory, restoreWebGuide, saveWebGuide, unpublishWebGuide } from "@/server/web-guides";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };
const slug = z.string().min(1).max(60);
const change = { slug, revision: z.number().int().positive(), updatedAt: z.number().int().nonnegative(),
  publicationId: z.string().min(1).max(160) };
const action = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("save"), revision: z.number().int().positive().nullable(), guide: webGuideInput }),
  z.strictObject({ action: z.literal("publish"), slug, revision: z.number().int().positive(), confirmWarnings: z.boolean() }),
  z.strictObject({ action: z.literal("restore"), slug, id: z.string().uuid(), revision: z.number().int().positive() }),
  z.strictObject({ action: z.literal("unpublish"), ...change }),
  z.strictObject({ action: z.literal("delete"), ...change }),
]);

export async function GET(request: Request) {
  try {
    await requirePermission(request, "draft:read");
    requireDatabase();
    const params = new URL(request.url).searchParams;
    const suggest = params.get("suggest");
    if (suggest !== null) {
      const base = suggest.toLowerCase().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50);
      return Response.json({ slug: await freeWebGuideSlug(base.length >= 3 ? base : "guide") }, { headers });
    }
    const history = params.get("history");
    if (history !== null) {
      const parsed = slug.safeParse(history);
      if (!parsed.success) throw new ApiError(400, "网址短名无效");
      return Response.json(await readWebGuideHistory(parsed.data, params), { headers });
    }
    const requested = params.get("slug");
    if (requested !== null) return Response.json(await readWebGuide(requested), { headers });
    return Response.json({ guides: await listWebGuides() }, { headers });
  } catch (error) {
    return apiError(error, request);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requirePermission(request, "draft:write");
    requireDatabase();
    const parsed = action.safeParse(await readJsonBody(request, bodyLimits.owner));
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path.join(".") ?? "";
      throw new ApiError(400, fieldMessage(field));
    }
    const body = parsed.data;
    if (body.action === "restore") return Response.json(await restoreWebGuide(user, body.slug, body.id, body.revision), { headers });
    assertCan(user, "publish");
    if (body.action === "save") return Response.json(await saveWebGuide(user, body.guide, body.revision), { headers });
    if (body.action === "delete") {
      await deleteWebGuide(user, body);
      revalidatePublicReads();
      return Response.json({ deleted: true }, { headers });
    }
    if (body.action === "publish") {
      const section = await publishWebGuide(user, body.slug, body.revision, body.confirmWarnings);
      revalidatePublicReads();
      return Response.json({ published: section.id }, { headers });
    }
    await unpublishWebGuide(user, body);
    revalidatePublicReads();
    return Response.json({ unpublished: true }, { headers });
  } catch (error) {
    return apiError(error, request);
  }
}

const fieldNames: Record<string, string> = {
  slug: "网址短名只能用小写英文、数字和短横线，3–60 个字符",
  title: "请填写攻略标题（最多 40 字）",
  playstyle: "请填写打法",
  summary: "请填写一句话开局判断（最多 300 字）",
  tips: "通用运营每条最多 300 字、最多 8 条",
  credit: "署名请写成「B站：作者名」或「阵容原创：作者名」",
  aliases: "外号最多 10 个，每个不超过 20 字",
  boards: "请加入 1–6 张棋盘",
  primaryTeamId: "请选择默认打开的棋盘",
  refreshTeamIds: "每次最多更新 6 张棋盘，请重新选择",
};
function fieldMessage(path: string) {
  const key = path.replace(/^guide\./, "").split(".")[0];
  return fieldNames[key] ?? (key === "carry" || key === "tank" || path.includes("boards") ? "每张棋盘最多标 3 名主C和 3 名主坦" : "请求格式错误");
}
