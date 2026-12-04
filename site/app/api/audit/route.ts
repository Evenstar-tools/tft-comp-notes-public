import { apiError, requireDatabase, requirePermission } from "@/server/access";
import { listAudit } from "@/server/auth/audit";

export async function GET(request: Request) {
  try {
    await requirePermission(request, "members:manage");
    requireDatabase();
    const before = Number(new URL(request.url).searchParams.get("before"));
    return Response.json({ entries: await listAudit(100, Number.isFinite(before) && before > 0 ? before : undefined) },
      { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return apiError(error, request);
  }
}
