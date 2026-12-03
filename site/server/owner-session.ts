import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const ownerCookieName = "tft_owner_session";
export const ownerSessionSeconds = 7 * 24 * 60 * 60;
export const defaultOwnerId = "edgeone-owner";
export const minOwnerCodeLength = 6;

function ownerCode() {
  const code = process.env.OWNER_ACCESS_CODE?.trim();
  return code && code.length >= minOwnerCodeLength && code.length <= 256 ? code : null;
}

export const minSessionSecretLength = 16;
let warnedWeakSessionSecret = false;

export function sessionSecretConfigured() {
  const secret = process.env.OWNER_SESSION_SECRET?.trim();
  return Boolean(secret && secret.length >= minSessionSecretLength);
}

// Without a dedicated secret the access code doubles as the HMAC key, so any
// leaked cookie allows offline guessing of a short code. Keep signing (an
// existing deployment must not lock its owner out) but say so in the logs.
function sessionSecret(code: string) {
  const secret = process.env.OWNER_SESSION_SECRET?.trim();
  if (secret && secret.length >= minSessionSecretLength) return secret;
  if (!warnedWeakSessionSecret && process.env.NODE_ENV === "production") {
    warnedWeakSessionSecret = true;
    console.warn(JSON.stringify({
      level: "warn",
      msg: "OWNER_SESSION_SECRET is missing or shorter than 16 characters; owner sessions are signed with the access code",
    }));
  }
  return code;
}

export function ownerLoginConfigured() {
  return ownerCode() !== null;
}

function equal(first: string, second: string) {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(first), digest(second));
}

export function acceptsOwnerCode(value: unknown) {
  const code = ownerCode();
  return code !== null && typeof value === "string" && value.length <= 256 && equal(code, value.trim());
}

function signature(payload: string, code: string) {
  return createHmac("sha256", sessionSecret(code)).update("tft-owner-session/v1:").update(payload).digest("base64url");
}

export function newOwnerSession(now = Date.now()) {
  const code = ownerCode();
  if (!code) throw new Error("站主口令尚未配置");
  const bound = Math.floor(now / 1000) + ownerSessionSeconds;
  const payload = `v1.${bound}.${randomBytes(18).toString("base64url")}`;
  return `${payload}.${signature(payload, code)}`;
}

export function validOwnerSession(value: string | undefined, now = Date.now()) {
  const code = ownerCode();
  const parts = value && /^v1\.(\d{10,12})\.([A-Za-z0-9_-]{24})\.([A-Za-z0-9_-]{43})$/.exec(value);
  if (!code || !parts) return false;
  const [, expires, nonce, received] = parts;
  const remaining = Number(expires) - Math.floor(now / 1000);
  return remaining > 0 && remaining <= ownerSessionSeconds &&
    equal(signature(`v1.${expires}.${nonce}`, code), received);
}

export async function hasOwnerSession() {
  const { cookies } = await import("next/headers");
  return validOwnerSession((await cookies()).get(ownerCookieName)?.value);
}

export function ownerCookieOptions(request: Request) {
  const origin = new URL(process.env.SITE_ORIGIN || request.url);
  const localHttp = origin.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
  return { httpOnly: true, sameSite: "lax" as const, secure: !localHttp, path: "/", maxAge: ownerSessionSeconds };
}
