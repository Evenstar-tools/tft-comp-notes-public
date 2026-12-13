import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { newOwnerSession, ownerCookieName } from "../server/owner-session.ts";
import { getDatabaseClient } from "../server/runtime-db.ts";

// All calls use a private in-memory DB, a memory-only image cache and a simulated Feishu document.
const moduleUrl = code => "data:text/javascript," + encodeURIComponent(code);
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "next/headers") return next(moduleUrl("export const cookies = () => globalThis.teamCookies"), context);
    if (specifier.endsWith("/runtime-media")) return next(moduleUrl(
      "export const mediaStore = () => ({ maxObjectBytes: 4 * 1024 * 1024, head: async () => true })"), context);
    if (specifier === "@/data") return next(new URL("../data/index.ts", import.meta.url).href, context);
    const target = specifier.startsWith("@/") ? new URL("../" + specifier.slice(2), import.meta.url).href : specifier;
    const local = (target.startsWith(".") || target.startsWith("file:")) && !context.parentURL?.includes("/node_modules/");
    return next(local && !/\.[cm]?[jt]s$|\.json$/.test(target) ? target + ".ts" : target, context);
  },
  load(url, context, next) {
    return next(url, url.endsWith(".json") ? { ...context, importAttributes: { type: "json" } } : context);
  },
});

const { PUT } = await import("../app/api/teams/route.ts");
const { POST } = await import("../app/api/writeback/route.ts");
const origin = "http://127.0.0.1";
const save = team => PUT(new Request(origin + "/api/teams", {
  method: "PUT", headers: { origin, "content-type": "application/json" }, body: JSON.stringify(team),
}));
const update = (team, bytes = 24) => {
  const body = new FormData();
  const header = Buffer.from("89504e470d0a1a0a0000000d494844520000002000000020", "hex");
  body.set("image", new Blob([header, new Uint8Array(bytes - header.length)], { type: "image/png" }), "board.png");
  body.set("teamId", team.id);
  body.set("revision", String(team.revision));
  body.set("sectionId", team.sectionId);
  return POST(new Request(origin + "/api/writeback", { method: "POST", headers: { origin }, body }));
};
const board = () => ({
  id: crypto.randomUUID(), revision: 0, updatedAt: "", name: "主宰寒冰", sectionId: "guide",
  category: "慢搜阵容", notes: "", pieces: [{ instanceId: crypto.randomUUID(), unitId: "ashe", stars: 2, items: [], position: 21 }],
});

function fakeDocument() {
  const blocks = [
    { block_id: "doc", block_type: 1, children: ["guide", "next"] },
    { block_id: "guide", block_type: 4 }, { block_id: "next", block_type: 4 },
  ];
  const ok = data => Response.json({ code: 0, data });
  const pending = new Map();
  const state = { requests: [], inserts: 0, updates: 0, uploads: 0, blocks, loseInsert: false, onUpload: null };
  globalThis.fetch = async (url, init) => {
    state.requests.push(url);
    if (url.includes("/oauth/")) return Response.json({ code: 0, access_token: "test", expires_in: 3600 });
    if (url.endsWith("/documents/doc")) return ok({ document: { revision_id: state.inserts + state.updates + 1 } });
    if (url.includes("/blocks?")) return ok({ items: blocks });
    if (url.includes("/children?")) {
      const previous = pending.get(url);
      if (previous) {
        assert.equal(init.body, previous.body, "a replay must use exactly the old insertion request");
        return ok({ children: previous.children });
      }
      state.inserts++;
      const { children, index } = JSON.parse(init.body);
      for (const child of children) child.block_id = crypto.randomUUID();
      blocks[0].children.splice(index, 0, ...children.map(child => child.block_id));
      blocks.push(...children);
      pending.set(url, { body: init.body, children });
      if (state.loseInsert) {
        state.loseInsert = false;
        return Response.json({ code: 1, msg: "response unavailable" }, { status: 502 });
      }
      return ok({ children });
    }
    if (url.endsWith("/medias/upload_all")) {
      await state.onUpload?.();
      return ok({ file_token: "upload" + ++state.uploads });
    }
    if (url.includes("/batch_update?")) {
      for (const request of JSON.parse(init.body).requests) {
        const block = blocks.find(item => item.block_id === request.block_id);
        if (request.replace_image) block.image = request.replace_image;
        if (request.update_text_elements) block.text = request.update_text_elements;
      }
      state.updates++;
      if (state.loseUpdate) {
        state.loseUpdate = false;
        return Response.json({ code: 1, msg: "response unavailable" }, { status: 502 });
      }
      return ok({});
    }
    throw new Error("Unexpected request " + url);
  };
  return state;
}

test("cloud saves and Feishu writeback preserve the last confirmed revision", async t => {
  const env = { DATABASE_URL: "file::memory:", DATABASE_AUTH_TOKEN: "test", OWNER_ACCESS_CODE: "team-test", OWNER_SESSION_SECRET: "isolated-team-test-session",
    FEISHU_WRITEBACK_ENABLED: "true", FEISHU_DOCUMENT_ID: "doc", FEISHU_APP_ID: "test", FEISHU_APP_SECRET: "test" };
  const old = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
  const fetch = globalThis.fetch;
  Object.assign(process.env, env);
  globalThis.teamCookies = new Map([[ownerCookieName, { value: newOwnerSession() }]]);
  const db = await getDatabaseClient();
  t.after(() => {
    db.close();
    delete globalThis.teamCookies;
    globalThis.fetch = fetch;
    for (const key of Object.keys(env)) {
      if (old[key] === undefined) delete process.env[key];
      else process.env[key] = old[key];
    }
  });

  await t.test("replaying a lost create or edit receipt does not fork, increment or overwrite a later edit", async () => {
    const initial = board();
    const { team } = await (await save(initial)).json();
    assert.deepEqual(await (await save(initial)).json(), { team });
    const changed = { ...team, notes: "追艾希" };
    const next = await (await save(changed)).json();
    assert.equal(next.team.revision, 2);
    assert.deepEqual(await (await save(changed)).json(), next);
    assert.equal((await save({ ...changed, notes: "另一个窗口" })).status, 409);
    assert.equal((await save(initial)).status, 409);
    await db.execute({ sql: "UPDATE teams SET owner_id='another' WHERE id=?", args: [team.id] });
    assert.equal((await save(changed)).status, 409);
  });

  await t.test("reject an image larger than the actual media store before any remote operation", async () => {
    const state = fakeDocument();
    const { team } = await (await save(board())).json();
    const response = await update(team, 4 * 1024 * 1024 + 1);
    assert.equal(response.status, 413);
    assert.equal(state.requests.length, 0);
  });

  await t.test("reconcile an uncertain insertion after edits without guessing a different section or duplicating blocks", async () => {
    const state = fakeDocument();
    state.loseInsert = true;
    const { team } = await (await save(board())).json();
    assert.equal((await update(team)).status, 502);
    const { team: next } = await (await save({ ...team, sectionId: "next" })).json();
    assert.equal((await update(next)).status, 409);
    const { team: renamed } = await (await save({ ...next, sectionId: "guide", name: "主唱寒冰" })).json();
    assert.equal((await update(renamed)).status, 200);
    assert.equal(state.inserts, 1);
    assert.equal(state.blocks[3].text.elements[0].text_run.content, renamed.name);
    assert.equal(state.blocks[4].image.token, "upload1");
    assert.equal((await (await update(renamed)).json()).unchanged, true);
    assert.equal(state.updates, 1);
  });

  await t.test("only the active board is locked during writeback and becomes editable again on success", async () => {
    const state = fakeDocument();
    const { team } = await (await save(board())).json();
    const { team: other } = await (await save(board())).json();
    const change = { ...team, notes: "改动后保留" };
    let attempts;
    state.onUpload = async () => {
      attempts = [(await save(change)).status, (await save({ ...other, notes: "另一套" })).status];
    };
    assert.equal((await update({ ...team, sectionId: "next" })).status, 409);
    assert.equal(state.requests.length, 0);
    assert.equal((await update(team)).status, 200);
    assert.deepEqual(attempts, [409, 200]);
    assert.equal((await save(change)).status, 200);
    assert.equal((await update(team)).status, 409);
  });

  await t.test("lost patch response allows a new save only if both pending blocks still match", async () => {
    const state = fakeDocument();
    const { team } = await (await save(board())).json();
    state.loseUpdate = true;
    assert.equal((await update(team)).status, 502);
    const { team: next } = await (await save({ ...team, name: "新阵容" })).json();
    const caption = state.blocks[3].text.elements[0].text_run;
    caption.content = "手动保留";
    assert.equal((await update(next)).status, 409);
    caption.content = team.name;
    state.blocks[4].image.token = "manual";
    assert.equal((await update(next)).status, 409);
    state.blocks[4].image.token = "upload1";
    assert.equal((await update(next)).status, 200);
    assert.equal(state.inserts, 1);
    assert.equal(state.blocks[4].image.token, "upload2");
    assert.equal(state.blocks[3].text.elements[0].text_run.content, next.name);
  });

  await t.test("losing ownership while uploading cannot patch the document or release a newer job", async () => {
    const state = fakeDocument();
    const { team } = await (await save(board())).json();
    state.onUpload = async () => {
      await db.execute("UPDATE settings SET value=json_set(value, '$.id', 'new-owner') WHERE key='feishu_lock'");
    };
    assert.equal((await update(team)).status, 409);
    assert.equal(state.updates, 0);
    assert.equal((await db.execute("SELECT json_extract(value, '$.id') AS id FROM settings WHERE key='feishu_lock'")).rows[0].id, "new-owner");
  });
});
