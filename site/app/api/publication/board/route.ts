import { revalidatePublicReads } from "@/server/revalidate-public";
import { z } from "zod";
import { ApiError, apiError, requireDatabase, requirePermission } from "@/server/access";
import { recordAudit } from "@/server/auth/audit";
import { editablePublishedBoard, publishBoardFormation, publishBoardPositions } from "@/server/publish-board";
import { teamBoardSchema, teamConditionsSchema } from "@/server/validate-team";
import { bodyLimits, readJsonBody } from "@/server/request-body";

const position = z.number().int().min(0).max(27);
const identifier = z.string().min(1).max(100);
const loadout = z.object({
  instanceId: identifier,
  unitId: identifier,
  stars: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  items: z.array(identifier).max(3),
});
const target = z.object({ publication: identifier.optional(), section: identifier, team: identifier });
const submission = z.object({
  publicationId: identifier,
  sectionId: identifier,
  expectedBoard: z.string().min(1).max(32768).optional(),
  confirmWarnings: z.boolean().optional(),
  team: z.object({
    id: identifier,
    pieces: z.array(loadout.extend({ position, alternate: loadout.optional() })).min(1).max(28),
    instrumentPositions: z.object({
      maracas: position.optional(),
      rainstick: position.optional(),
      infernalIdol: position.optional(),
    }).strict().optional(),
  }),
});

const headers = { "Cache-Control": "no-store" };

const formation = submission.extend({
  team: teamBoardSchema.extend({ id: identifier, conditions: teamConditionsSchema, guideConditions: teamConditionsSchema }),
});

export async function GET(request: Request) {
  try {
    await requirePermission(request, "draft:read");
    const parsed = target.safeParse(Object.fromEntries(new URL(request.url).searchParams));
    if (!parsed.success) throw new ApiError(400, "缺少发布版本、章节或棋盘");
    const { publication, section, team: id } = parsed.data;
    const { publication: current, team } = await editablePublishedBoard(publication, section, id);
    return Response.json({ team, publicationId: current.id }, { headers });
  } catch (error) {
    return apiError(error, request);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requirePermission(request, "publish");
    requireDatabase();
    const parsed = submission.safeParse(await readJsonBody(request, bodyLimits.owner));
    if (!parsed.success) throw new ApiError(400, "棋盘格式不正确");
    const { publicationId, sectionId, team, expectedBoard, confirmWarnings } = parsed.data;
    const result = await publishBoardPositions(publicationId, sectionId, team, user, expectedBoard, confirmWarnings);
    if (!("warning" in result)) {
      revalidatePublicReads();
      await recordAudit(user, "board.publish", `guide:${sectionId}/${team.id}`, "发布了棋盘站位");
    }
    return Response.json(result, { headers });
  } catch (error) {
    return apiError(error, request);
  }
}

export async function PUT(request: Request) {
  try {
    const user = await requirePermission(request, "publish");
    requireDatabase();
    const parsed = formation.safeParse(await readJsonBody(request, bodyLimits.owner));
    if (!parsed.success) throw new ApiError(400, "棋盘格式不正确");
    const { publicationId, sectionId, team, expectedBoard, confirmWarnings } = parsed.data;
    const result = await publishBoardFormation(publicationId, sectionId, team, user, expectedBoard, confirmWarnings);
    if (!("warning" in result)) {
      revalidatePublicReads();
      await recordAudit(user, "board.publish", `guide:${sectionId}/${team.id}`, "发布了棋盘阵容");
    }
    return Response.json(result, { headers });
  } catch (error) {
    return apiError(error, request);
  }
}
