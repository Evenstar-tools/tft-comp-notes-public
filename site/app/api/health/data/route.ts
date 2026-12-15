import { gunzipSync } from "node:zlib";
import { activeFast, readFastTrends } from "../../../../server/fast-release.ts";
import { checkDataFreshness, checkFastFreshness } from "../../../../domain/data-freshness.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  const fast = await activeFast();
  const packed = fast && await readFastTrends(fast.version);
  if (fast && !packed) return Response.json({ ok: false }, { status: 503, headers: { "Cache-Control": "no-store" } });
  const health = fast && packed
    ? checkFastFreshness({ ...fast.family }, JSON.parse(gunzipSync(Buffer.from(packed, "base64")).toString("utf8")))
    : checkDataFreshness();
  return Response.json(health, {
    status: health.ok ? 200 : 503,
    headers: { "Cache-Control": "no-store" },
  });
}
