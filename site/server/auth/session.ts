import { createHash, randomBytes } from "node:crypto";
import { database } from "../runtime-db";

// Server-side sessions (P1). The cookie holds a random token; the database
// stores only its SHA-256, so a leaked table cannot be replayed as cookies.
// Sessions can be revoked one by one and expire after a week without use,
// with an absolute limit of 30 days from sign-in.
export const sessionCookieName = "tft_session";
export const sessionIdleMs = 7 * 24 * 60 * 60 * 1000;
export const sessionAbsoluteMs = 30 * 24 * 60 * 60 * 1000;
// Sliding expiry writes at most once per interval instead of on every request.
export const sessionTouchMs = 10 * 60 * 1000;

const tokenPattern = /^v2\.([A-Za-z0-9_-]{43})$/;

export type SessionUser = { userId: string; displayName: string };

function tokenId(secret: string) {
  return createHash("sha256").update(secret).digest("hex");
}

function sessionId(token: string | undefined) {
  const match = token ? tokenPattern.exec(token) : null;
  return match ? tokenId(match[1]) : null;
}

export async function createSession(userId: string, userAgent: string | null, now = Date.now()) {
  const secret = randomBytes(32).toString("base64url");
  const db = database();
  await db.batch([
    db.prepare("DELETE FROM sessions WHERE expires_at <= ? OR revoked_at IS NOT NULL").bind(now),
    db.prepare(
      "INSERT INTO sessions (id,user_id,created_at,expires_at,last_seen_at,revoked_at,user_agent) VALUES (?,?,?,?,?,NULL,?)",
    ).bind(tokenId(secret), userId, now, now + sessionIdleMs, now, userAgent?.slice(0, 200) ?? null),
    db.prepare("UPDATE users SET last_login_at=? WHERE id=?").bind(now, userId),
  ]);
  return `v2.${secret}`;
}

type SessionRow = {
  user_id: string;
  display_name: string;
  status: string;
  created_at: number;
  expires_at: number;
  last_seen_at: number;
  revoked_at: number | null;
};

export async function readSession(token: string | undefined, now = Date.now()): Promise<SessionUser | null> {
  const id = sessionId(token);
  if (!id) return null;
  const row = await database().prepare(
    "SELECT s.user_id,u.display_name,u.status,s.created_at,s.expires_at,s.last_seen_at,s.revoked_at " +
    "FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.id=?",
  ).bind(id).first<SessionRow>();
  if (!row || row.revoked_at !== null || row.status !== "active") return null;
  const absolute = Number(row.created_at) + sessionAbsoluteMs;
  if (Number(row.expires_at) <= now || absolute <= now) return null;
  if (now - Number(row.last_seen_at) >= sessionTouchMs) {
    await database().prepare("UPDATE sessions SET last_seen_at=?,expires_at=? WHERE id=? AND revoked_at IS NULL")
      .bind(now, Math.min(now + sessionIdleMs, absolute), id).run();
  }
  return { userId: row.user_id, displayName: row.display_name };
}

export async function revokeSession(token: string | undefined, now = Date.now()) {
  const id = sessionId(token);
  if (!id) return false;
  const result = await database().prepare("UPDATE sessions SET revoked_at=? WHERE id=? AND revoked_at IS NULL")
    .bind(now, id).run();
  return result.meta.changes > 0;
}

export function sessionCookieOptions(request: Request) {
  const origin = new URL(process.env.SITE_ORIGIN || request.url);
  const localHttp = origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  return { httpOnly: true, sameSite: "lax" as const, secure: !localHttp, path: "/", maxAge: sessionAbsoluteMs / 1000 };
}
