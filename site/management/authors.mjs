import { authorDigest, body, json } from "../pilot/admin.mjs";
import { Problem } from "../pilot/storage.mjs";
import { authorDraftList, authorDraftState, createAuthorDraft, saveAuthorDraft } from "./contributions.mjs";
import { drain } from "./sample.mjs";

// Only the owner can issue or revoke a credential. Plaintext is returned once.
export async function authorsRoute(req, env) {
  const db = env.DB;
  if (req.method === "GET") {
    return json((await db.prepare("SELECT id, name, created FROM authors WHERE revoked IS NULL ORDER BY created DESC").all()).results);
  }
  if (env.WRITES_DISABLED === "1") throw new Problem(403, "当前仅可查看。");
  const data = await body(req, 2048);
  if (data.action === "revoke" && typeof data.id === "string") {
    await db.batch([
      db.prepare("UPDATE authors SET revoked=?, code=NULL WHERE id=? AND revoked IS NULL").bind(Date.now(), data.id),
      db.prepare("DELETE FROM author_sessions WHERE author=?").bind(data.id),
    ]);
    return json({ ok: true });
  }
  if (data.action === "rotate" && typeof data.id === "string") {
    const code = "writer-" + crypto.randomUUID().replaceAll("-", "");
    const [result] = await db.batch([
      db.prepare("UPDATE authors SET code=? WHERE id=? AND revoked IS NULL RETURNING name")
        .bind(await authorDigest(env, code), data.id),
      db.prepare("DELETE FROM author_sessions WHERE author=?").bind(data.id),
    ]);
    if (!result.results.length) throw new Problem(409, "口令已停用，请刷新列表。");
    return json({name:result.results[0].name, code});
  }
  const name = typeof data.name === "string" && data.name.trim().normalize("NFC");
  if (data.action !== "issue" || !name || !/^[\p{L}\p{N} _·-]{1,24}$/u.test(name) || /^(?:站主|管理员|系统|admin|owner)$/i.test(name))
    throw new Problem(400, "请填写 1 至 24 字的作者名，可用文字、数字、空格和短横线。");
  const code = "writer-" + crypto.randomUUID().replaceAll("-", "");
  const id = crypto.randomUUID(), created = Date.now();
  const result = await db.prepare("INSERT OR IGNORE INTO authors(id,name,code,created) VALUES(?,?,?,?)")
    .bind(id, name, await authorDigest(env, code), created).run();
  if (!result.meta.changes) throw new Problem(409, "已存在同名作者。若口令丢失，请点「换口令」保留原稿。");
  return json({ id, name, code, created });
}

// Writers only work on their own records. Never fall through to the owner's
// home settings, inbox, draft history, or credentials.
export async function writerRoute(req, env, user, source, ctx) {
  const { pathname } = new URL(req.url);
  const writable = env.WRITES_DISABLED !== "1";
  const config = () => source(env, "authoring");
  const writeConfig = async (publish = false) => {
    const [base, index, meta] = await Promise.all([config(), source(env, "index"), publish ? source(env, "cohort") : null]);
    return { ...base, index, meta };
  };
  const db = env.DB;
  if (req.method === "GET" && pathname === "/api/boards")
    return json(await authorDraftList(db, user, await config()));
  if (req.method === "POST" && writable && pathname === "/api/create")
    return json(await createAuthorDraft(db, user, await body(req), await writeConfig()));
  const match = /^\/api\/(state|save)\/([a-f0-9-]{36})$/.exec(pathname);
  if (match?.[1] === "state" && req.method === "GET") {
    const state = await authorDraftState(db, user, match[2], await config());
    return json({ ...state, csrf: user.csrf, guest: env.GUEST_ORIGIN, writable: writable && !state.submitted });
  }
  if (match?.[1] === "save" && req.method === "POST" && writable) {
    const input = await body(req);
    const settings = input?.action === "publish" ? await writeConfig(true) : await config();
    const result = await saveAuthorDraft(db, user, match[2], input, settings);
    if (result.queued) ctx.waitUntil(drain(db, match[2]));
    return json(result);
  }
  throw new Problem(403, "作者只能管理自己的稿件。");
}
