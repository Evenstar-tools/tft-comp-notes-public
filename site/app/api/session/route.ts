import { markSession } from "@/server/auth/session-hint";
import { sessionHint } from "@/lib/session-hint";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { can, permissionsOf, roleLabels } from "@/domain/roles";
import { apiError, assertSameOrigin, currentUser, databaseConfigured, ApiError, type SignedInUser } from "@/server/access";
import { recordAudit } from "@/server/auth/audit";
import { feishuLoginEnabled } from "@/server/auth/feishu-login";
import { roleOfUser, userByLoginName } from "@/server/auth/members";
import { decoyHash, normalizeLoginName, verifyPassword } from "@/server/auth/passwords";
import { createSession, revokeSession, sessionCookieName, sessionCookieOptions } from "@/server/auth/session";
import { ensureOwnerUser } from "@/server/auth/users";
import { checkLoginAllowed, clearLoginFailures, loginClientKey, recordLoginFailure } from "@/server/login-throttle";
import {
  acceptsOwnerCode, newOwnerSession, ownerCookieName, ownerCookieOptions, ownerLoginConfigured,
} from "@/server/owner-session";
import { bodyLimits, readJsonBody } from "@/server/request-body";

const headers = { "Cache-Control": "no-store" };

// isOwner is kept for the existing pages: it means "may use the workspace".
function sessionState(user: SignedInUser | null) {
  return {
    signedIn: Boolean(user),
    isOwner: Boolean(user && can(user.role, "draft:read")),
    user: user && { id: user.userId, displayName: user.displayName, role: user.role, roleLabel: roleLabels[user.role] },
    permissions: permissionsOf(user?.role),
    loginConfigured: ownerLoginConfigured(),
    memberLogin: databaseConfigured(),
    feishuLogin: feishuLoginEnabled(),
    databaseConfigured: databaseConfigured(),
  };
}

function clearCookie(response: NextResponse, name: string, request: Request) {
  response.cookies.set(name, "", { ...ownerCookieOptions(request), maxAge: 0 });
}

export async function GET(request: Request) {
  const user = await currentUser();
  const response = NextResponse.json(sessionState(user), { headers });
  const hinted = (await cookies()).get(sessionHint)?.value === "1";
  if (hinted !== Boolean(user)) {
    markSession(response, request, Boolean(user));
  }
  return response;
}

// Member login: login name and password. Unknown names still pay for a hash
// comparison so the response time does not reveal which names exist.
async function memberLogin(loginName: unknown, password: unknown) {
  const name = normalizeLoginName(loginName);
  const member = name ? await userByLoginName(name) : null;
  const matches = typeof password === "string" && password.length <= 128 &&
    await verifyPassword(password, member?.passwordHash ?? await decoyHash());
  if (!member || !matches) return null;
  if (!member.active) throw new ApiError(403, "该账号已停用，请联系站主");
  const role = await roleOfUser(member.userId);
  if (!role) throw new ApiError(403, "该账号还没有分配身份，请联系站主");
  return { userId: member.userId, displayName: member.displayName, role };
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const body = await readJsonBody(request, bodyLimits.session) as { code?: unknown; loginName?: unknown; password?: unknown } | null;
    const byPassword = typeof body?.loginName === "string" && body.loginName.trim() !== "";
    if (byPassword && !databaseConfigured()) throw new ApiError(503, "云端数据库尚未配置，成员账号暂不可用");
    if (!byPassword) {
      if (!ownerLoginConfigured()) throw new ApiError(503, "站主口令尚未配置");
      if (typeof body?.code !== "string") throw new ApiError(400, "请输入口令");
    }
    const key = loginClientKey(request);
    const limit = await checkLoginAllowed(key);
    if (!limit.allowed) {
      return NextResponse.json({ error: "口令尝试次数过多，请稍后再试" }, {
        status: 429, headers: { ...headers, "Retry-After": String(limit.retryAfterSeconds) },
      });
    }

    let user: SignedInUser | null;
    if (byPassword) {
      user = await memberLogin(body!.loginName, body!.password);
      if (!user) {
        await recordLoginFailure(key);
        throw new ApiError(401, "账号或口令不正确");
      }
    } else {
      if (!acceptsOwnerCode(body!.code)) {
        await recordLoginFailure(key);
        throw new ApiError(401, "站主口令不正确");
      }
      user = databaseConfigured()
        ? { userId: await ensureOwnerUser(), displayName: "站主", role: "owner" }
        : null;
    }
    await clearLoginFailures(key);

    if (!user) {
      // A site without a database keeps the signed stateless owner cookie.
      const response = NextResponse.json(sessionState({ userId: "edgeone-owner", displayName: "站主", role: "owner" }), { headers });
      response.cookies.set(ownerCookieName, newOwnerSession(), ownerCookieOptions(request));
      markSession(response, request, true);
      return response;
    }
    const token = await createSession(user.userId, request.headers.get("user-agent"));
    await recordAudit(user, "login", `user:${user.userId}`, byPassword ? "用账号口令登录" : "用站主口令登录");
    const response = NextResponse.json(sessionState(user), { headers });
    response.cookies.set(sessionCookieName, token, sessionCookieOptions(request));
    markSession(response, request, true);
    clearCookie(response, ownerCookieName, request);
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
    const response = NextResponse.json(sessionState(null), { headers });
    clearCookie(response, sessionCookieName, request);
    markSession(response, request, false);
    clearCookie(response, ownerCookieName, request);
    return response;
  } catch (error) {
    return apiError(error, request);
  }
}
