import { revalidatePublicReads } from "@/server/revalidate-public";
import {
  apiError,
  ApiError,
  assertCan,
  database,
  requirePermission,
} from "@/server/access";
import { recordAudit } from "@/server/auth/audit";
import {
  draftDocument,
  editGuidePreview,
  livePublication,
  ownerContentBasePublication,
  publicGuidePublication,
  publishSections,
  publishedSnapshotSource,
  restorePublication,
  synchronizeDocument,
} from "@/server/publication";
import { listWebEdits } from "@/server/owner-content";
import { snapshotChanges, type RestorePreview } from "@/domain/publication-review";
import { z } from "zod";
import { bodyLimits, readJsonBody } from "@/server/request-body";
import { guideMainSuggestions } from "@/domain/guide-main-suggestions";
import type { PlacementBatch } from "@/domain/guide-placement";
import { currentPatchRecommendations } from "@/server/patch-recommendations";
import currentPatch from "@/data/current-patch.json";
import { activeFast } from "@/server/fast-release";
import familyStats from "@/data/guide-family-stats.json";
import placement from "@/data/guide-placement.json";
const actionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("sync") }),
  z.object({ action: z.literal("preview"), draftId: z.string().uuid(), sectionId: z.string().max(100), primaryTeamId: z.string().uuid(), summaryBlockId: z.string().max(100).optional(), stageTeamIds: z.array(z.string().uuid()).max(100).optional() }),
  z.object({
    action: z.literal("publish"),
    draftId: z.string().uuid(),
    sectionIds: z.array(z.string().max(100)).max(500),
    removeIds: z.array(z.string().max(100)).max(500).default([]),
    note: z.string().max(80).optional(),
  }),
  z.object({ action: z.literal("rollback"), id: z.string().uuid(), expectedCurrentId: z.string().min(1).max(160).optional() }),
]);
export async function GET(request: Request) {
  try {
    await requirePermission(request, "draft:read");
    const headers = { "Cache-Control": "no-store" };
    const snapshotId = new URL(request.url).searchParams.get("restore");
    if (snapshotId !== null) {
      if (!z.string().uuid().safeParse(snapshotId).success) throw new ApiError(400, "发布版本无效");
      const [current, target] = await Promise.all([ownerContentBasePublication(), ownerContentBasePublication(snapshotId)]);
      const preview: RestorePreview = { currentId: current.id, snapshotId: target.id,
        sections: snapshotChanges(current, target), webEdits: await listWebEdits(target, "published") };
      return Response.json(preview, { headers });
    }
    const before = new URL(request.url).searchParams.get("before");
    if (before !== null && !z.string().uuid().safeParse(before).success) throw new ApiError(400, "快照分页位置无效");
    const history = await database()
      .prepare(
        `SELECT snapshots.id, snapshots.created_at, snapshot_meta.created_by_name, snapshot_meta.note, snapshot_meta.parent_id
         FROM snapshots LEFT JOIN snapshot_meta ON snapshot_meta.id=snapshots.id
         WHERE ? IS NULL OR (snapshots.created_at,snapshots.rowid)<(SELECT created_at,rowid FROM snapshots WHERE id=?)
         ORDER BY snapshots.created_at DESC, snapshots.rowid DESC LIMIT 21`,
      ).bind(before, before)
      .all<{ id: string }>();
    const page = { history: history.results.slice(0, 20), ...(history.results.length > 20 && { before: history.results[19].id }) };
    if (before) return Response.json(page, { headers });
    const jobs = await database()
      .prepare(
        "SELECT id,kind,status,updated_at FROM sync_jobs ORDER BY updated_at DESC LIMIT 8",
      )
      .all();
    const publicGuides = await publicGuidePublication();
    const mainReviews = publicGuides ? guideMainSuggestions(publicGuides, (await activeFast())?.family ?? familyStats, placement as unknown as PlacementBatch,
      currentPatch, currentPatchRecommendations(publicGuides)?.reviewedRollingPatch) : [];
    return Response.json(
      {
        draft: await draftDocument(),
        live: await livePublication(),
        liveSource: (await publishedSnapshotSource()).repository ? "repository" : "snapshot",
        ...page,
        jobs: jobs.results,
        webDrafts: await listWebEdits(await ownerContentBasePublication(), "drafts"),
        mainSuggestions: mainReviews.filter(review => review.reason === "better"),
        missingMainSamples: mainReviews.filter(review => review.reason === "missing"),
      },
      { headers },
    );
  } catch (error) {
    return apiError(error, request);
  }
}
export async function POST(request: Request) {
  try {
    const user = await requirePermission(request, "draft:write");
    const parsed = actionSchema.safeParse(await readJsonBody(request, bodyLimits.owner));
    if (!parsed.success) throw new ApiError(400, "请求格式错误");
    const body = parsed.data;
    if (body.action !== "preview") assertCan(user, "publish");
    if (body.action === "sync") {
      const draft = await synchronizeDocument();
      await recordAudit(user, "feishu.sync", "draft", "从飞书同步了草稿");
      return Response.json({ draft });
    }
    if (body.action === "preview") {
      await editGuidePreview(body.draftId, body.sectionId, body.primaryTeamId, body.summaryBlockId, body.stageTeamIds);
      return Response.json({ saved: true });
    }
    if (body.action === "publish") {
      if (
        !Array.isArray(body.sectionIds) ||
        !Array.isArray(body.removeIds ?? [])
      )
        throw new ApiError(400, "章节选择格式错误");
      const live = await publishSections(body.draftId, body.sectionIds, body.removeIds, user, body.note);
      revalidatePublicReads();
      await recordAudit(user, "publication.publish", "publication",
        `发布了 ${body.sectionIds.length} 篇攻略${body.removeIds?.length ? `，下线 ${body.removeIds.length} 篇` : ""}`);
      return Response.json({ live });
    }
    if (body.action === "rollback") {
      await restorePublication(body.id, body.expectedCurrentId);
      revalidatePublicReads();
      await recordAudit(user, "publication.rollback", `snapshot:${body.id}`, "回滚到了一个历史发布版本");
      return Response.json({ live: await livePublication() });
    }
    throw new ApiError(400, "未知操作");
  } catch (error) {
    return apiError(error, request);
  }
}
