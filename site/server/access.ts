import { randomUUID } from "node:crypto";
import { database } from "./runtime-db";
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
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export function databaseConfigured() {
  return Boolean(process.env.DATABASE_URL?.trim());
}
export function requireDatabase() {
  if (!databaseConfigured()) throw new ApiError(503, "云端数据库尚未配置，暂无法读写云端数据");
}
async function ownerId() {
  return databaseConfigured() ? await setting("owner_id") || defaultOwnerId : defaultOwnerId;
}
// Server-side sessions (tft_session) when the database is configured; signed
// v1 cookies are still accepted so owners signed in before the switch, and
// local sites without a database, keep working until those cookies expire.
async function signedInOwner() {
  const { cookies } = await import("next/headers");
  const jar = await cookies();
  const token = jar.get(sessionCookieName)?.value;
  if (token && databaseConfigured()) {
    const user = await readSession(token);
    if (user && user.userId === await ownerId()) return user;
  }
  if (validOwnerSession(jar.get(ownerCookieName)?.value)) return { userId: await ownerId(), displayName: "站主" };
  return null;
}
export async function requireOwner(request?: Request) {
  if (request && !["GET", "HEAD"].includes(request.method)) assertSameOrigin(request);
  const owner = await signedInOwner();
  if (!owner) throw new ApiError(401, "请先登录站主账号");
  return owner;
}
export async function currentOwner() {
  try {
    return await signedInOwner();
  } catch {
    return null;
  }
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
  "/api/owner/export",
  "/api/publication",
  "/api/publication/board",
  "/api/session",
  "/api/teams",
  "/api/writeback",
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
