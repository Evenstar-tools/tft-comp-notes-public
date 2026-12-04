import { createHash, randomBytes } from "node:crypto";
import { ApiError } from "../access-error";

// Feishu web login (OAuth authorization code with PKCE). Off until the owner
// turns on web login for the Feishu app, registers the callback address and
// sets FEISHU_LOGIN_ENABLED=true.
export const feishuStateCookie = "tft_feishu_login";
export const feishuCallbackPath = "/api/auth/feishu/callback";
const stateSeconds = 10 * 60;

export type FeishuMode = "login" | "invite" | "bind";
export type FeishuState = { state: string; verifier: string; mode: FeishuMode; invite?: string; next: string };

export function feishuLoginEnabled() {
  return process.env.FEISHU_LOGIN_ENABLED === "true" && Boolean(process.env.FEISHU_APP_ID && process.env.FEISHU_APP_SECRET) &&
    Boolean(process.env.DATABASE_URL?.trim());
}

export function siteOrigin(request: Request) {
  const configured = process.env.SITE_ORIGIN?.split(",")[0]?.trim();
  try {
    if (configured) return new URL(configured).origin;
  } catch {}
  return new URL(request.url).origin;
}

export function safeNext(value: string | null | undefined) {
  return value && value.startsWith("/") && !value.startsWith("//") && !value.includes("\\") && value.length <= 300 ? value : "/manage";
}

export function newFeishuLogin(request: Request, mode: FeishuMode, invite: string | undefined, next: string) {
  const login: FeishuState = {
    state: randomBytes(24).toString("base64url"),
    verifier: randomBytes(48).toString("base64url"),
    mode, ...invite ? { invite } : {}, next: safeNext(next),
  };
  const url = new URL("https://accounts.feishu.cn/open-apis/authen/v1/authorize");
  url.searchParams.set("client_id", process.env.FEISHU_APP_ID ?? "");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", siteOrigin(request) + feishuCallbackPath);
  url.searchParams.set("state", login.state);
  url.searchParams.set("code_challenge", createHash("sha256").update(login.verifier).digest("base64url"));
  url.searchParams.set("code_challenge_method", "S256");
  return { url: url.href, cookie: Buffer.from(JSON.stringify(login)).toString("base64url") };
}

export function readFeishuState(cookie: string | undefined): FeishuState | null {
  if (!cookie || cookie.length > 2000) return null;
  try {
    const value = JSON.parse(Buffer.from(cookie, "base64url").toString("utf8")) as FeishuState;
    return typeof value.state === "string" && typeof value.verifier === "string" &&
      ["login", "invite", "bind"].includes(value.mode) ? { ...value, next: safeNext(value.next) } : null;
  } catch {
    return null;
  }
}

export function feishuStateCookieOptions(request: Request) {
  const origin = new URL(siteOrigin(request));
  const localHttp = origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  return { httpOnly: true, sameSite: "lax" as const, secure: !localHttp, path: "/api/auth/feishu", maxAge: stateSeconds };
}

type Fetch = typeof fetch;

// Exchanges the authorization code for the signed-in Feishu user.
export async function feishuUser(request: Request, code: string, verifier: string, fetcher: Fetch = fetch) {
  const token = await fetcher("https://open.feishu.cn/open-apis/authen/v2/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      grant_type: "authorization_code",
      client_id: process.env.FEISHU_APP_ID,
      client_secret: process.env.FEISHU_APP_SECRET,
      code,
      redirect_uri: siteOrigin(request) + feishuCallbackPath,
      code_verifier: verifier,
    }),
  }).then(response => response.json() as Promise<{ code?: number; access_token?: string }>);
  if (token.code !== 0 || !token.access_token) throw new ApiError(502, "飞书登录未完成，请重试");
  const info = await fetcher("https://open.feishu.cn/open-apis/authen/v1/user_info", {
    headers: { Authorization: `Bearer ${token.access_token}` },
  }).then(response => response.json() as Promise<{ code?: number; data?: { open_id?: string; name?: string } }>);
  if (info.code !== 0 || !info.data?.open_id) throw new ApiError(502, "读取飞书账号失败，请重试");
  return { openId: info.data.open_id, name: info.data.name ?? "" };
}
