import { randomUUID } from "node:crypto";
import { ApiError } from "./access-error";
import { database } from "./runtime-db";
import { can, roleLabels, type Permission, type Role } from "../domain/roles";
import { roleOfUser } from "./auth/members";
import { readSession, sessionCookieName } from "./auth/session";
import { defaultOwnerId, ownerCookieName, validOwnerSession } from "./owner-session";

export { database };
export async function setting(key: string) {
  const row = await database()
    .prepare("SELECT value FROM settings WHERE key = ?")
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? null;
}
export async function setSetting(key: string, value: string) {
  await database()
    .prepare(
      "INSERT INTO settings (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    )
    .bind(key, value)
    .run();
}
export { ApiError };
export function databaseConfigured() {
  return Boolean(process.env.DATABASE_URL?.trim());
}
export function requireDatabase() {
  if (!databaseConfigured()) throw new ApiError(503, "云端数据库尚未配置，暂无法读写云端数据");
}
async function ownerId() {
  return databaseConfigured() ? await setting("owner_id") || defaultOwnerId : defaultOwnerId;
}
export type SignedInUser = { userId: string; displayName: string; role: Role };
// Server-side sessions (tft_session) when the database is configured; signed
// v1 cookies are still accepted so owners signed in before the switch, and
// local sites without a database, keep working until those cookies expire.
async function signedInUser(): Promise<SignedInUser | null> {
  const { cookies } = await import("next/headers");
  const jar = await cookies();
  const token = jar.get(sessionCookieName)?.value;
  if (token && databaseConfigured()) {
    const user = await readSession(token);
    const role = user && await roleOfUser(user.userId);
    if (user && role) return { ...user, role };
  }
  if (validOwnerSession(jar.get(ownerCookieName)?.value)) return { userId: await ownerId(), displayName: "站主", role: "owner" };
  return null;
}
// Every signed-in route goes through here: same-origin writes, a session,
// and a role that grants the permission (domain/roles.ts).
export async function requirePermission(request: Request | undefined, permission: Permission) {
  if (request && !["GET", "HEAD"].includes(request.method)) assertSameOrigin(request);
  const user = await signedInUser();
  if (!user) throw new ApiError(401, "请先登录");
  if (!can(user.role, permission)) throw new ApiError(403, `当前身份「${roleLabels[user.role]}」不能执行此操作`);
  return user;
}
export function assertCan(user: SignedInUser, permission: Permission) {
  if (!can(user.role, permission)) throw new ApiError(403, `当前身份「${roleLabels[user.role]}」不能执行此操作`);
}
export async function requireOwner(request?: Request) {
  return requirePermission(request, "members:manage");
}
export async function currentUser() {
  try {
    return await signedInUser();
  } catch {
    return null;
  }
}
// A signed-in member who may use the workspace pages (any role).
export async function currentMember() {
  const user = await currentUser();
  return user && can(user.role, "draft:read") ? user : null;
}
export function assertSameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  const allowed = new Set<string>([new URL(request.url).origin]);
  for (const item of (process.env.SITE_ORIGIN || "").split(",")) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    try { allowed.add(new URL(trimmed).origin); } catch {}
  }
  if (!origin || !allowed.has(origin)) throw new ApiError(403, "请求来源不匹配");
}
const safeErrorPaths = new Set([
  "/api/document/open",
  "/api/owner/content",
  "/api/owner/content/history",
  "/api/owner/export",
  "/api/publication",
  "/api/publication/board",
  "/api/session",
  "/api/web-guides",
  "/api/teams",
  "/api/writeback",
  "/api/account",
  "/api/audit",
  "/api/invitations",
  "/api/members",
]);

function requestPath(request: Request) {
  try {
    const path = new URL(request.url).pathname;
    if (safeErrorPaths.has(path)) return path;
    if (path.startsWith("/api/media/")) return "/api/media/[token]";
  } catch {
    return undefined;
  }
}

// Log only known route names and a request ID for support diagnostics.
export function apiError(error: unknown, request?: Request) {
  if (error instanceof ApiError)
    return Response.json({ error: error.message }, { status: error.status });
  const requestId = randomUUID();
  console.error(JSON.stringify({
    level: "error",
    msg: "API failure",
    requestId,
    method: request?.method,
    path: request ? requestPath(request) : undefined,
  }));
  return Response.json(
    { error: "操作未完成，请稍后重试；草稿仍保留。", requestId },
    { status: 500 },
  );
}
