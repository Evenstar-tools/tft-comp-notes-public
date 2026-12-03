import { NextResponse } from "next/server";
import { apiError, assertSameOrigin, database, databaseConfigured, ApiError } from "@/server/access";
import { checkLoginAllowed, clearLoginFailures, loginClientKey, recordLoginFailure } from "@/server/login-throttle";
import {
  acceptsOwnerCode, defaultOwnerId, hasOwnerSession, newOwnerSession, ownerCookieName, ownerCookieOptions,
  ownerLoginConfigured,
} from "@/server/owner-session";
import { bodyLimits, readJsonBody } from "@/server/request-body";

const headers = { "Cache-Control": "no-store" };

function isOwner(signedIn: boolean) {
  return {
    signedIn,
    isOwner: signedIn,
    loginConfigured: ownerLoginConfigured(),
    databaseConfigured: databaseConfigured(),
  };
}

export async function GET() {
  return NextResponse.json(isOwner(await hasOwnerSession()), { headers });
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    if (!ownerLoginConfigured()) throw new ApiError(503, "站主口令尚未配置");
    const body = await readJsonBody(request, bodyLimits.session) as { code?: unknown } | null;
    if (typeof body?.code !== "string") throw new ApiError(400, "请输入站主口令");
    const key = loginClientKey(request);
    const limit = await checkLoginAllowed(key);
    if (!limit.allowed) {
      return NextResponse.json({ error: "口令尝试次数过多，请稍后再试" }, {
        status: 429, headers: { ...headers, "Retry-After": String(limit.retryAfterSeconds) },
      });
    }
    if (!acceptsOwnerCode(body.code)) {
      await recordLoginFailure(key);
      throw new ApiError(401, "站主口令不正确");
    }
    await clearLoginFailures(key);

    if (databaseConfigured()) {
      // Imported sites keep their existing owner id so current drafts stay editable.
      await database().prepare(
        "INSERT INTO settings (key,value) VALUES ('owner_id',?) ON CONFLICT(key) DO NOTHING",
      ).bind(defaultOwnerId).run();
    }
    const response = NextResponse.json(isOwner(true), { headers });
    response.cookies.set(ownerCookieName, newOwnerSession(), ownerCookieOptions(request));
    return response;
  } catch (error) {
    return apiError(error, request);
  }
}

export async function DELETE(request: Request) {
  try {
    assertSameOrigin(request);
    const response = NextResponse.json(isOwner(false), { headers });
    response.cookies.set(ownerCookieName, "", { ...ownerCookieOptions(request), maxAge: 0 });
    return response;
  } catch (error) {
    return apiError(error, request);
  }
}
