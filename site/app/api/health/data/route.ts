import { checkDataFreshness } from "../../../../domain/data-freshness.ts";

export const dynamic = "force-dynamic";

export function GET() {
  const health = checkDataFreshness();
  return Response.json(health, {
    status: health.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
