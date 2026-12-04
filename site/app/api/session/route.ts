import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { apiError, assertSameOrigin, currentOwner, databaseConfigured, ApiError } from "@/server/access";
import { createSession, revokeSession, sessionCookieName, sessionCookieOptions } from "@/server/auth/session";
import { ensureOwnerUser } from "@/server/auth/users";
import { checkLoginAllowed, clearLoginFailures, loginClientKey, recordLoginFailure } from "@/server/login-throttle";
import {
  acceptsOwnerCode, newOwnerSession, ownerCookieName, ownerCookieOptions, ownerLoginConfigured,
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

function clearCookie(response: NextResponse, name: string, request: Request) {
  response.cookies.set(name, "", { ...ownerCookieOptions(request), maxAge: 0 });
}

export async function GET() {
  return NextResponse.json(isOwner(Boolean(await currentOwner())), { headers });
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

    const response = NextResponse.json(isOwner(true), { headers });
    if (databaseConfigured()) {
      // The access code signs in the owner account (its breakglass identity);
      // the session lives in the database so it can be revoked.
      const ownerId = await ensureOwnerUser();
      const token = await createSession(ownerId, request.headers.get("user-agent"));
      response.cookies.set(sessionCookieName, token, sessionCookieOptions(request));
      clearCookie(response, ownerCookieName, request);
    } else {
      response.cookies.set(ownerCookieName, newOwnerSession(), ownerCookieOptions(request));
    }
    return response;
  } catch (error) {
    return apiError(error, request);
  }
}

export async function DELETE(request: Request) {
  try {
    assertSameOrigin(request);
    const token = (await cookies()).get(sessionCookieName)?.value;
    // Signing out still clears this browser's cookies if the revoke fails.
    if (token && databaseConfigured()) await revokeSession(token).catch(() => {
      console.error(JSON.stringify({ level: "error", msg: "Session revoke failed", path: "/api/session" }));
    });
    const response = NextResponse.json(isOwner(false), { headers });
    clearCookie(response, sessionCookieName, request);
    clearCookie(response, ownerCookieName, request);
    return response;
  } catch (error) {
    return apiError(error, request);
  }
}
