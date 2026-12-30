import { WorkerEntrypoint } from "cloudflare:workers";
import { Problem, published, save, state, pendingSample } from "./storage.mjs";
import { pilotLink, scope } from "../domain/position-pilot.ts";

const cookie = "__Host-tft_position";
const hours = 8;
const encode = value => new TextEncoder().encode(value);
const token = () => crypto.randomUUID() + crypto.randomUUID();
const cookieValue = (id, age) => cookie + "=" + id + "; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=" + age;
export function json(data, status = 200, session) {
  return Response.json(data, { status, headers: {
    "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    ...(session !== undefined && { "Set-Cookie": cookieValue(session, session ? hours * 3600 : 0) }),
  } });
}

async function opaque(env, value) {
  const key = await crypto.subtle.importKey("raw", encode(env.SESSION_SECRET),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return btoa(String.fromCharCode(...new Uint8Array(await crypto.subtle.sign("HMAC", key, encode(value)))));
}

export async function body(request, limit = 32000) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
      Number(request.headers.get("content-length")) > limit) throw new Problem(400, "请求格式不符。");
  const reader = request.body?.getReader();
  if (!reader) throw new Problem(400, "缺少内容。");
  let value = "", size = 0;
  const decoder = new TextDecoder();
  for (;;) {
    const { done, value: bytes } = await reader.read();
    if (done) break;
    size += bytes.byteLength;
    if (size > limit) { await reader.cancel(); throw new Problem(413, "请求过大。"); }
    value += decoder.decode(bytes, { stream: true });
  }
  try {
    const data = JSON.parse(value + decoder.decode());
    if (data && typeof data === "object" && !Array.isArray(data)) return data;
  } catch { /* Reject malformed JSON. */ }
  throw new Problem(400, "内容无效。");
}

export const authorDigest = (env,code) => opaque(env,"writer:" + code);

async function login(request, env, db, allowAuthors) {
  const { code } = await body(request);
  const key = await opaque(env, "login:" + (request.headers.get("CF-Connecting-IP") || "local"));
  const now = Date.now(), bucket = Math.floor(now / 300000);
  const row = await db.prepare(`INSERT INTO attempts(id,window,n) VALUES(?,?,1)
    ON CONFLICT(id) DO UPDATE SET n=CASE WHEN window=excluded.window THEN n+1 ELSE 1 END,
    window=excluded.window RETURNING n`).bind(key, bucket).first();
  if (row.n > 5) throw new Problem(429, "尝试次数过多，请稍后重试。");
  const owner = typeof code === "string" && crypto.subtle.timingSafeEqual(
    encode(await opaque(env, "access:" + code)), encode(await opaque(env, "access:" + env.OWNER_ACCESS_CODE)));
  const writer = !owner && allowAuthors && typeof code === "string" && /^writer-[0-9a-f]{32}$/.test(code)
    ? await db.prepare("SELECT id,name,code FROM authors WHERE code=? AND revoked IS NULL").bind(await authorDigest(env,code)).first() : null;
  if (!owner && !writer) throw new Problem(401, "登录口令不正确。");
  const id = token(), csrf = token();
  const keyId = await opaque(env, "session:" + id), expires = now + hours * 3600000;
  const loginBatch = await db.batch([
    db.prepare("DELETE FROM attempts WHERE id=? OR window<?").bind(key, bucket - 1),
    db.prepare("DELETE FROM sessions WHERE expires<=?").bind(now),
    ...(allowAuthors ? [db.prepare("DELETE FROM author_sessions WHERE expires<=?").bind(now)] : []),
    // Recheck inside the transaction in case the owner just rotated the author code.
    writer ? db.prepare("INSERT INTO author_sessions(id,author,expires,csrf) SELECT ?,id,?,? FROM authors WHERE id=? AND code=? AND revoked IS NULL")
      .bind(keyId,expires,csrf,writer.id,writer.code)
      : db.prepare("INSERT INTO sessions(id,expires,csrf) VALUES(?,?,?)").bind(keyId,expires,csrf),
  ]);
  if (writer && !loginBatch.at(-1).meta.changes) throw new Problem(401, "口令已变更，请重新登录。");
  return json({ csrf, ...(writer && {authorId:writer.id, authorName:writer.name}) }, 200, id);
}

// This named binding is the only surface the public Worker can reach.
export class PublishedPositions extends WorkerEntrypoint {
  async published(key) {
    if (key !== scope || this.env.READS_DISABLED === "1") throw Error("unavailable");
    return published(this.env.DB);
  }
}

async function route(request, env) {
  const url = new URL(request.url), path = url.pathname;
  if (url.origin !== env.ADMIN_ORIGIN) throw new Problem(403, "入口无效。");
  if (request.method === "GET" && !path.startsWith("/api/")) {
    const html = path === "/" || pilotLink(path + url.search);
    if (!html && path !== "/favicon.svg" && !/^\/(app\.(js|css)|(?:images|assets|art|icons|tft|data|static|media)\/[a-zA-Z0-9_./%-]+\.(?:png|webp|svg|jpg|avif))$/.test(path))
      throw new Problem(404, "目前仅试用爵士金克丝八级盘。");
    return serve(request,env,html);
  }
  if(!env.BOARD)throw new Problem(503,"试点未配置。");
  const auth=await authenticate(request,env);
  if(auth instanceof Response)return auth;
  const {user}=auth,db=env.DB;
  const board = JSON.parse(env.BOARD);
  if (request.method === "GET" && path === "/api/pending-sample") return json({ job: await pendingSample(db, board) });
  if (request.method === "GET" && path === "/api/state")
    return json({ ...await state(db, board), csrf: user.csrf, guest: env.GUEST_ORIGIN, writable: env.WRITES_DISABLED !== "1" });
  if (path === "/api/save" && env.WRITES_DISABLED !== "1") return json(await save(db, board, await body(request)));
  throw new Problem(403, "当前操作未开放。");
}

export default {
  async fetch(request, env) {
    try { return await route(request, env); }
    catch (error) {
      if (error instanceof Problem) return json({ error: error.message }, error.status);
      return json({ error: "暂时无法访问数据，请保留当前编辑并重试。" }, 503);
    }
  },
};

export async function serve(request,env,html) {
  const url=new URL(request.url),path=url.pathname;
    const asset = await env.ASSETS.fetch(new URL(html ? "/index.html" : path, url).href);
    const headers = new Headers(asset.headers);
    headers.set("Cache-Control", "private, no-store");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("X-Robots-Tag", "noindex, nofollow");
    headers.set("Content-Security-Policy", "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; object-src 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' " + env.GUEST_ORIGIN);
    return new Response(asset.body, { status: asset.status, headers });
}

export async function authenticate(request,env,allowAuthors=false) {
  const url=new URL(request.url),path=url.pathname;
  const db = env.DB;
  if (!db || !(env.SESSION_SECRET?.length >= 32) || !(env.OWNER_ACCESS_CODE?.length >= 20))
    throw new Problem(503, "管理站未启用。");
  if (url.search || !["GET", "POST"].includes(request.method)) throw new Problem(405, "不支持该请求。");
  if (request.method === "POST") {
    if (request.headers.get("Origin") !== env.ADMIN_ORIGIN) throw new Problem(403, "请在管理站内操作。");
    if (path === "/api/login") return login(request, env, db, allowAuthors);
  }
  const value = (request.headers.get("Cookie") ?? "").split(/;\s*/).find(c => c.startsWith(cookie + "="))?.slice(cookie.length + 1);
  const id = value && await opaque(env, "session:" + value);
  // Separate tables keep a writer session out of owner-only routes, including a rollback to an older Worker.
  const owner = id && await db.prepare("SELECT csrf FROM sessions WHERE id=? AND expires>?").bind(id, Date.now()).first();
  const writer = !owner && id && allowAuthors ? await db.prepare(
    "SELECT s.csrf,a.id AS authorId,a.name AS authorName FROM author_sessions s JOIN authors a ON a.id=s.author WHERE s.id=? AND s.expires>? AND a.revoked IS NULL")
    .bind(id,Date.now()).first() : null;
  const user = owner || writer;
  if (request.method === "GET" && path === "/api/session") return json({ signedIn: !!user, ...(writer || {}) });
  if (!user) throw new Problem(401, "请登录管理站。");
  if (request.method === "GET") return {user};
  if ( request.headers.get("X-CSRF-Token") !== user.csrf)
    throw new Problem(403, "登录已变更，请重新登录。");
  if (path === "/api/logout") {
    await db.prepare(writer ? "DELETE FROM author_sessions WHERE id=?" : "DELETE FROM sessions WHERE id=?").bind(id).run();
    return json({}, 200, "");
  }
  return {user};
}
