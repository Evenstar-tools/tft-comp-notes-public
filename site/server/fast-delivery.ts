import { timingSafeEqual } from "node:crypto";
import { maxFastBytes } from "../domain/fast-release.ts";
import { ApiError } from "./access-error.ts";
import { activateFast, fastEnabled } from "./fast-release.ts";
import { readJsonBody } from "./request-body.ts";

const headers = { "Cache-Control": "no-store" };

export async function deliverFast(request: Request, invalidate: () => void) {
  if (!fastEnabled()) return new Response(null, { status: 404, headers });
  const expected = Buffer.from("Bearer " + process.env.TFT_FAST_RELEASE_TOKEN);
  const received = Buffer.from(request.headers.get("Authorization") ?? "");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) {
    return new Response(null, { status: 401, headers });
  }
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") {
    return new Response(null, { status: 415, headers });
  }
  try {
    const body = await readJsonBody(request, maxFastBytes);
    const result = await activateFast(body);
    invalidate();
    return Response.json(result, { headers });
  } catch (error) {
    // No request contents, authorization headers or database details in the response.
    return Response.json({ error: "快更未确认，请核对回执" },
      { status: error instanceof ApiError ? error.status : 409, headers });
  }
}
