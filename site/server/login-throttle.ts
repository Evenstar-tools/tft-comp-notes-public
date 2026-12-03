import { createHash } from "node:crypto";
import { database } from "./runtime-db";

// Failed owner logins are counted per client and site-wide. With a database the
// counters live in `login_attempts`, so every EdgeOne instance shares them; the
// in-memory map is only the fallback for local runs without a database or when
// the database cannot be reached (login must stay possible).
export const maxFailuresPerClient = 5;
export const maxFailuresSiteWide = 50;
export const failureWindowMs = 15 * 60 * 1000;
export const lockoutMs = 15 * 60 * 1000;
export const siteWideKey = "*";

type Attempt = { count: number; windowStart: number; lockedUntil: number };
const memory = new Map<string, Attempt>();

function hashed(value: string) {
  return createHash("sha256").update("tft-login-throttle/v1:").update(value).digest("base64url").slice(0, 22);
}

// EdgeOne sets EO-Connecting-IP to the address that reached its edge; clients
// cannot override it. X-Forwarded-For is client-controlled and only a fallback.
export function loginClientKey(request: Request) {
  const headers = request.headers;
  const address = headers.get("eo-connecting-ip")?.trim() ||
    headers.get("x-real-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "unknown";
  return `ip:${hashed(address)}`;
}

function limitFor(key: string) {
  return key === siteWideKey ? maxFailuresSiteWide : maxFailuresPerClient;
}

function databaseConfigured() {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function expired(attempt: Attempt, now: number) {
  return now - attempt.windowStart > failureWindowMs || (attempt.lockedUntil > 0 && attempt.lockedUntil <= now);
}

function memoryRecord(key: string, now: number) {
  const previous = memory.get(key);
  const attempt = previous && !expired(previous, now)
    ? { ...previous, count: previous.count + 1 }
    : { count: 1, windowStart: now, lockedUntil: 0 };
  if (attempt.count >= limitFor(key)) attempt.lockedUntil = now + lockoutMs;
  memory.set(key, attempt);
}

function memoryLockedUntil(key: string, now: number) {
  const attempt = memory.get(key);
  if (!attempt) return 0;
  if (expired(attempt, now)) {
    memory.delete(key);
    return 0;
  }
  return attempt.lockedUntil;
}

async function databaseRecord(key: string, now: number) {
  const row = await database().prepare(
    `INSERT INTO login_attempts (key,count,window_start,locked_until) VALUES (?,1,?,0)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN ? - window_start > ? OR (locked_until > 0 AND locked_until <= ?) THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN ? - window_start > ? OR (locked_until > 0 AND locked_until <= ?) THEN ? ELSE window_start END,
       locked_until = 0
     RETURNING count`,
  ).bind(key, now, now, failureWindowMs, now, now, failureWindowMs, now, now).first<{ count: number }>();
  if (Number(row?.count ?? 0) >= limitFor(key)) {
    await database().prepare("UPDATE login_attempts SET locked_until=? WHERE key=?").bind(now + lockoutMs, key).run();
  }
}

async function databaseLockedUntil(keys: string[], now: number) {
  const { results } = await database().prepare(
    `SELECT MAX(locked_until) AS locked_until FROM login_attempts WHERE key IN (${keys.map(() => "?").join(",")}) AND locked_until > ?`,
  ).bind(...keys, now).all<{ locked_until: number | null }>();
  return Number(results[0]?.locked_until ?? 0);
}

function warnFallback(error: unknown) {
  console.warn(JSON.stringify({
    level: "warn",
    msg: "login throttle fell back to memory",
    error: error instanceof Error ? error.message : "unknown",
  }));
}

export async function checkLoginAllowed(key: string, now = Date.now()) {
  const keys = [key, siteWideKey];
  let lockedUntil = Math.max(...keys.map(item => memoryLockedUntil(item, now)));
  if (databaseConfigured()) {
    try {
      lockedUntil = Math.max(lockedUntil, await databaseLockedUntil(keys, now));
    } catch (error) {
      warnFallback(error);
    }
  }
  return lockedUntil > now
    ? { allowed: false, retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000) }
    : { allowed: true, retryAfterSeconds: 0 };
}

export async function recordLoginFailure(key: string, now = Date.now()) {
  for (const item of [key, siteWideKey]) {
    if (databaseConfigured()) {
      try {
        await databaseRecord(item, now);
        continue;
      } catch (error) {
        warnFallback(error);
      }
    }
    memoryRecord(item, now);
  }
}

// A successful login clears the client's counter (not the site-wide one) and
// prunes rows whose window and lockout have both passed.
export async function clearLoginFailures(key: string, now = Date.now()) {
  memory.delete(key);
  if (!databaseConfigured()) return;
  try {
    await database().batch([
      database().prepare("DELETE FROM login_attempts WHERE key=?").bind(key),
      database().prepare("DELETE FROM login_attempts WHERE locked_until <= ? AND window_start < ?")
        .bind(now, now - failureWindowMs),
    ]);
  } catch (error) {
    warnFallback(error);
  }
}

export function resetLoginThrottleMemory() {
  memory.clear();
}
