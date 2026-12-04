import { NextResponse } from "next/server";
import { currentUser } from "@/server/access";
import { describeInvitation } from "@/server/auth/members";
import { feishuLoginEnabled, feishuStateCookie, feishuStateCookieOptions, newFeishuLogin, type FeishuMode } from "@/server/auth/feishu-login";

export const dynamic = "force-dynamic";

// Starts Feishu login: ?mode=login (default), ?mode=invite&invite=<token> to
// join through an invitation, or ?mode=bind to add Feishu to the signed-in account.
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const back = (code: string) => NextResponse.redirect(new URL(`/manage?feishu=${code}`, request.url), { headers: { "Cache-Control": "no-store" } });
  if (!feishuLoginEnabled()) return back("off");
  const mode: FeishuMode = params.get("mode") === "invite" ? "invite" : params.get("mode") === "bind" ? "bind" : "login";
  const invite = params.get("invite") ?? undefined;
  if (mode === "invite" && !(await describeInvitation(invite))) return back("invite-invalid");
  if (mode === "bind" && !(await currentUser())) return back("signed-out");
  const login = newFeishuLogin(request, mode, mode === "invite" ? invite : undefined, params.get("next") ?? "/manage");
  const response = NextResponse.redirect(login.url, { headers: { "Cache-Control": "no-store" } });
  response.cookies.set(feishuStateCookie, login.cookie, feishuStateCookieOptions(request));
  return response;
}
