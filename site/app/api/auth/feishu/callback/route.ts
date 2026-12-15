import { markSession } from "@/server/auth/session-hint";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ApiError, currentUser } from "@/server/access";
import { recordAudit } from "@/server/auth/audit";
import { feishuLoginEnabled, feishuStateCookie, feishuStateCookieOptions, feishuUser, readFeishuState } from "@/server/auth/feishu-login";
import { acceptWithFeishu, bindFeishu, roleOfUser, userByFeishu } from "@/server/auth/members";
import { createSession, sessionCookieName, sessionCookieOptions } from "@/server/auth/session";

export const dynamic = "force-dynamic";

// Feishu sends the browser back here. Every outcome ends on a page with a
// ?feishu=<result> code that the login box turns into a message.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const login = readFeishuState((await cookies()).get(feishuStateCookie)?.value);
  const finish = (code: string, next = "/manage", token?: string) => {
    const target = new URL(next, request.url);
    if (code !== "ok") target.searchParams.set("feishu", code);
    const response = NextResponse.redirect(target, { headers: { "Cache-Control": "no-store" } });
    response.cookies.set(feishuStateCookie, "", { ...feishuStateCookieOptions(request), maxAge: 0 });
    if (token) {
      response.cookies.set(sessionCookieName, token, sessionCookieOptions(request));
      markSession(response, request, true);
    }
    return response;
  };
  if (!feishuLoginEnabled()) return finish("off");
  if (params.get("error")) return finish("denied");
  const code = params.get("code");
  if (!login || !code || params.get("state") !== login.state) return finish("expired");
  try {
    const feishu = await feishuUser(request, code, login.verifier);
    const userAgent = request.headers.get("user-agent");
    if (login.mode === "bind") {
      const user = await currentUser();
      if (!user) return finish("signed-out");
      await bindFeishu(user, feishu);
      return finish("bound", login.next);
    }
    if (login.mode === "invite") {
      const member = await acceptWithFeishu(login.invite ?? "", feishu);
      return finish("ok", login.next, await createSession(member.userId, userAgent));
    }
    const member = await userByFeishu(feishu.openId);
    if (!member) return finish("not-member");
    if (!member.active) return finish("disabled");
    if (!(await roleOfUser(member.userId))) return finish("no-role");
    await recordAudit(member, "login", `user:${member.userId}`, "用飞书登录");
    return finish("ok", login.next, await createSession(member.userId, userAgent));
  } catch (error) {
    if (error instanceof ApiError && error.status === 409) return finish(login.mode === "bind" ? "bind-conflict" : "already-joined");
    if (error instanceof ApiError && error.status === 404) return finish("invite-invalid");
    console.error(JSON.stringify({ level: "error", msg: "Feishu login failed", mode: login.mode }));
    return finish("failed");
  }
}
