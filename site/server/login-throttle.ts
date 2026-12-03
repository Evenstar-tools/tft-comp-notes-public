import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { database } from "./runtime-db";

export const maxFailuresPerClient = 5;
export const failureWindowMs = 15 * 60 * 1000;
export const lockoutMs = 15 * 60 * 1000;

type Attempt = { count: number; windowStart: number; lockedUntil: number };
const memory = new Map<string, Attempt>();
let nextMemoryCleanup = 0;

function hashed(value: string) {
  return createHash("sha256").update("tft-login-throttle/v1:").update(value).digest("base64url").slice(0, 22);
}

// EdgeOne sets EO-Connecting-IP and appends the connecting address to XFF.
export function loginClientKey(request: Request) {
  const edge = request.headers.get("eo-connecting-ip")?.trim();
  const forwarded = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  const address = [edge, forwarded].find(value => value && isIP(value)) ?? "unknown";
  return `ip:${hashed(address)}`;
}

function databaseConfigured() {
  return Boolean(process.env.DATABASE_URL?.trim());
}

function expired(attempt: Attempt, now: number) {
  return attempt.lockedUntil > 0
    ? attempt.lockedUntil <= now
    : now - attempt.windowStart >= failureWindowMs;
}

function memoryRecord(key: string, now: number) {
  if (now >= nextMemoryCleanup) {
    for (const [attemptKey, attempt] of memory) {
      if (expired(attempt, now)) memory.delete(attemptKey);
    }
    nextMemoryCleanup = now + failureWindowMs;
  }
  const previous = memory.get(key);
  if (previous && previous.lockedUntil > now) return;
  const attempt = previous && !expired(previous, now)
    ? { ...previous, count: previous.count + 1 }
    : { count: 1, windowStart: now, lockedUntil: 0 };
  if (attempt.count >= maxFailuresPerClient) attempt.lockedUntil = now + lockoutMs;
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
  const resetCount = `(locked_until > 0 AND locked_until <= excluded.window_start)
    OR (locked_until = 0 AND excluded.window_start - window_start >= ?)`;
  // Count and lock together, and preserve an active lock on concurrent failures.
  await database().prepare(
    `INSERT INTO login_attempts (key,count,window_start,locked_until) VALUES (?,1,?,0)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN ${resetCount} THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN ${resetCount} THEN excluded.window_start ELSE window_start END,
       locked_until = CASE
         WHEN locked_until = 0 AND excluded.window_start - window_start < ? AND count + 1 >= ?
           THEN excluded.window_start + ?
         ELSE 0
       END
     WHERE locked_until <= excluded.window_start`,
  ).bind(key, now, failureWindowMs, failureWindowMs, failureWindowMs, maxFailuresPerClient, lockoutMs).run();
}

async function databaseLockedUntil(key: string, now: number) {
  const row = await database().prepare(
    "SELECT locked_until FROM login_attempts WHERE key=? AND locked_until > ?",
  ).bind(key, now).first<{ locked_until: number }>();
  return row?.locked_until ?? 0;
}

function warnFallback() {
  console.warn("Login throttle could not use the shared database.");
}

export async function checkLoginAllowed(key: string, now = Date.now()) {
  let lockedUntil = memoryLockedUntil(key, now);
  if (databaseConfigured()) {
    try {
      lockedUntil = Math.max(lockedUntil, await databaseLockedUntil(key, now));
    } catch {
      warnFallback();
    }
  }
  return lockedUntil > now
    ? { allowed: false, retryAfterSeconds: Math.ceil((lockedUntil - now) / 1000) }
    : { allowed: true, retryAfterSeconds: 0 };
}

export async function recordLoginFailure(key: string, now = Date.now()) {
  if (databaseConfigured()) {
    try {
      await databaseRecord(key, now);
      return;
    } catch {
      warnFallback();
    }
  }
  memoryRecord(key, now);
}

export async function clearLoginFailures(key: string, now = Date.now()) {
  memory.delete(key);
  if (!databaseConfigured()) return;
  try {
    await database().batch([
      database().prepare("DELETE FROM login_attempts WHERE key=?").bind(key),
      database().prepare("DELETE FROM login_attempts WHERE locked_until <= ? AND window_start < ?")
        .bind(now, now - failureWindowMs),
    ]);
  } catch {
    warnFallback();
  }
}

export function resetLoginThrottleMemory() {
  memory.clear();
  nextMemoryCleanup = 0;
}
