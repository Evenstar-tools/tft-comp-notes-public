import { markSession } from "@/server/auth/session-hint";
import { NextResponse } from "next/server";
import { roleDescriptions, roleLabels } from "@/domain/roles";
import { apiError, assertSameOrigin, ApiError, requireDatabase } from "@/server/access";
import { feishuLoginEnabled } from "@/server/auth/feishu-login";
import { acceptWithPassword, describeInvitation } from "@/server/auth/members";
import { createSession, sessionCookieName, sessionCookieOptions } from "@/server/auth/session";
import { checkLoginAllowed, loginClientKey, recordLoginFailure } from "@/server/login-throttle";
import { bodyLimits, readJsonBody } from "@/server/request-body";

const headers = { "Cache-Control": "no-store" };

// What the invitation page shows: the role offered, or the member a reset
// link is for. Unknown, used and expired links all read as invalid.
export async function GET(request: Request) {
  try {
    requireDatabase();
    const invite = await describeInvitation(new URL(request.url).searchParams.get("token"));
    if (!invite) throw new ApiError(404, "邀请链接无效、已使用或已过期");
    return NextResponse.json({
      ...invite, roleLabel: roleLabels[invite.role], roleDescription: roleDescriptions[invite.role], feishuLogin: feishuLoginEnabled(),
    }, { headers });
  } catch (error) {
    return apiError(error, request);
  }
}

// Accepting with a login name and password signs the new member in.
export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    requireDatabase();
    const key = loginClientKey(request);
    const limit = await checkLoginAllowed(key);
    if (!limit.allowed) throw new ApiError(429, "尝试次数过多，请稍后再试");
    const body = await readJsonBody(request, bodyLimits.session) as Record<string, unknown> | null;
    let member;
    try {
      member = await acceptWithPassword({ token: body?.token, loginName: body?.loginName, displayName: body?.displayName, password: body?.password });
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) await recordLoginFailure(key);
      throw error;
    }
    const response = NextResponse.json({ joined: true, displayName: member.displayName }, { headers });
    markSession(response, request, true);
    response.cookies.set(sessionCookieName, await createSession(member.userId, request.headers.get("user-agent")), sessionCookieOptions(request));
    return response;
  } catch (error) {
    return apiError(error, request);
  }
}
