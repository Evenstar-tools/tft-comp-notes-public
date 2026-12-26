import { test } from "node:test";
import assert from "node:assert/strict";
import { start } from "../pilot/runtime.mjs";
import { addToSheet } from "../domain/owner-topics.ts";
import { boardsForBuild } from "./catalog.mjs";
import { createGuide, createdBoard, createdList } from "./authored.mjs";
import { saveTopic, topics } from "./inbox.mjs";
import { context, feed, manageSave, manageState } from "./records.mjs";

const { boards, meta, rules } = await boardsForBuild();
const all = [...boards.values()];
const board = all.find(b => b.href === "/guides/jazz-jinx?team=lv8");
const sibling = all.find(b => b.section === board.section && b.id !== board.id);
const { edition, build } = board;
const units = board.sheet.pieces.map(p => p.unitId);
const config = { edition, build, catalog: rules, categories: ["八级运营"], aliases: {},
  names: Object.fromEntries(units.map(id => [id, id])) };
const seed = { units, title: "新阵容", name: "八级", category: "八级运营" };
const doc = { id: "private-source", title: "private-title", status: "补充变阵", text: "血量低时优先补控制。",
  internal: "private-comment", proof: "private-proof", saved: "2026-01-01", target: board.href, roster: units };

async function open(t) {
  const { db, mf } = await start({ ui: false, sockets: false });
  t.after(() => mf.dispose());
  const read = uid => topics(db, edition, uid);
  const add = async (input, field = "notes") => {
    const { uid } = await saveTopic(db, config, { build, doc: input });
    return { uid, revision: (await read(uid)).revision, field };
  };
  const state = async b => manageState(db, await context(db, b));
  const edit = async (b, action, revision, layout, extra = {}) => {
    const ctx = await context(db, b);
    return manageSave(db, ctx, { scope: b.scope, baseline: ctx.board.baseline,
      operation: crypto.randomUUID(), action, revision, layout, ...extra }, meta);
  };
  const release = async () => {
    const raw = await feed(db, edition);
    assert.doesNotMatch(raw, /private-/);
    for (const row of await read()) assert.ok(!raw.includes(row.uid));
    return JSON.parse(raw);
  };
  return { db, read, add, state, edit, release };
}

async function winner(first, second) {
  const results = await Promise.allSettled([first, second]);
  assert.deepEqual(results.filter(r => r.status === "rejected").map(r => r.reason.status), [409]);
  return results.findIndex(r => r.status === "fulfilled");
}

async function retry(save, topic) {
  const result = await save(topic);
  await assert.rejects(save(undefined), { status: 409 });
  await assert.rejects(save({ ...topic, revision: topic.revision + 1 }), { status: 409 });
  return result;
}

test("concurrent imports preserve owner edits and reject stale topics and builds", async t => {
  const { db, read, add, edit } = await open(t);
  const [ref, duplicate] = await Promise.all([add(doc), add(doc)]);
  assert.equal(duplicate.uid, ref.uid);
  const revised = { ...doc, text: "前排质量够再升九。", board: board.id, action: "publish" };
  await saveTopic(db, config, { build, ...ref, doc: revised });
  const second={...doc,id:"second"};
  await assert.rejects(saveTopic(db,config,{build,entries:[second,{}]}),{status:400});
  assert.equal((await read()).length,1);
  const batch=await saveTopic(db,config,{build,entries:[doc,second,second]});
  assert.equal(batch.count,1);
  assert.equal((await read(batch.uid)).source,second.id);
  assert.equal((await saveTopic(db,config,{build,entries:[doc,second]})).count,0);
  const row = await read(ref.uid);
  assert.equal(row.doc.text, revised.text);
  assert.equal(row.board, null);
  assert.ok(!("action" in row.doc));
  await assert.rejects(saveTopic(db, config, { build, ...ref, doc }), { status: 409 });
  await assert.rejects(saveTopic(db, config, { build: "obsolete", doc }), { status: 409 });
  await assert.rejects(edit(board, "draft", 0, addToSheet(board.sheet, ref.field, doc), { topic: ref }), { status: 409 });
});

test("observation and data corrections cannot become drafts, and transfer cannot publish directly", async t => {
  const { db, add, edit, state, release } = await open(t);
  const layout = addToSheet(board.sheet, "notes", doc);
  for (const status of ["继续观察", "修正口径", "搁置"]) {
    const topic = await add({ ...doc, id: status, status });
    await assert.rejects(createGuide(db, { ...seed, id: crypto.randomUUID(), topic }, config), { status: 400 });
    await assert.rejects(edit(board, "draft", 0, layout, { topic }), { status: 400 });
  }
  const topic = await add(doc);
  await assert.rejects(edit(board, "publish", 0, layout, { topic }), { status: 400 });
  const unsafe = await add({ ...doc, id: "link", text: "https://example.invalid/private-proof" });
  await assert.rejects(edit(board, "draft", 0, layout, { topic: unsafe }), { status: 400 });
  assert.equal((await state(board)).draft, null);
  assert.deepEqual((await release()).boards, {});
});

test("concurrent new-guide creation binds one private seed and publishes only reviewed fields", async t => {
  const { db, read, add, state, edit, release } = await open(t);
  const topic = await add({ ...doc, status: "试写新阵" });
  const ids = [crypto.randomUUID(), crypto.randomUUID()];
  const create = (id, ref) => createGuide(db, { ...seed, id, topic: ref }, config);
  const id = ids[await winner(create(ids[0], topic), create(ids[1], topic))];
  assert.equal((await retry(ref => create(id, ref), topic)).id, id);
  assert.deepEqual((await createdList(db)).map(row => row.id), [id]);
  const b = await createdBoard(db, id, config);
  assert.equal((await read(topic.uid)).board, b.id);
  const { draft } = await state(b);
  assert.equal(draft.layout.notes, doc.text);
  const opening = { ...doc, id: "private-opening", text: "先合前排装。" };
  const extra = await add(opening, "p_open");
  const layout = addToSheet(draft.layout, extra.field, opening);
  const saved = await edit(b, "draft", draft.version, layout, { topic: extra });
  assert.deepEqual((await release()).boards, {});
  await edit(b, "publish", saved.version, layout);
  const published = (await release()).boards[b.id];
  assert.equal(published.layout.notes, doc.text);
  assert.equal(published.created.copy.p_open, opening.text);
  assert.equal((await read(topic.uid)).progress, "已发布");
  assert.equal((await read(extra.uid)).progress, "已发布");
});

test("shared prose appends to the current draft and follows publication and restore", async t => {
  const { read, add, state, edit, release } = await open(t);
  const field = Object.keys(board.sheet.copy)[0];
  const topic = await add(doc, field);
  const hand = structuredClone(board.sheet);
  hand.copy[field] = "前排先追两星。";
  const operation = crypto.randomUUID();
  const save = ref => edit(board, "draft", 0, hand, { operation, topic: ref });
  await save();
  assert.ok((await save()).repeated);
  await assert.rejects(save(topic), { status: 409 });
  const stale = addToSheet(board.sheet, field, doc);
  await assert.rejects(edit(board, "draft", 1, stale, { topic }), { status: 409 });
  const layout = addToSheet(hand, field, doc);
  await edit(board, "draft", 1, layout, { topic });
  assert.equal((await state(board)).draft.layout.copy[field], hand.copy[field] + doc.text);
  assert.equal((await read(topic.uid)).progress, "草稿");
  assert.deepEqual((await release()).stories, {});
  await edit(board, "publish", 2, layout);
  assert.equal((await release()).stories[board.section].changes[field][1], layout.copy[field]);
  assert.equal((await state(sibling)).current.layout.copy[field], layout.copy[field]);
  assert.equal((await read(topic.uid)).progress, "已发布");
  await edit(board, "restore", 3, null, { target: 0 });
  assert.equal((await state(sibling)).current.layout.copy[field], board.sheet.copy[field]);
  assert.equal((await read(topic.uid)).progress, "已改稿");
});

test("a draft retry cannot transfer another topic with identical prose", async t => {
  const { db, read, add, edit } = await open(t);
  const refs = [await add(doc), await add({ ...doc, id: "private-other" })];
  const operation = crypto.randomUUID();
  const layout = addToSheet(board.sheet, "notes", doc);
  const save = ref => edit(board, "draft", 0, layout, { topic: ref, operation });
  const i = await winner(save(refs[0]), save(refs[1]));
  const row = await read(refs[i].uid);
  assert.equal(row.board, board.id);
  const update = changes => saveTopic(db, config, { build, uid: row.uid, revision: row.revision,
    doc: { ...row.doc, ...changes } });
  await assert.rejects(update({ text: "临时改文案。" }), { status: 409 });
  await update({ internal: "private-follow-up" });
  assert.ok((await retry(save, refs[i])).repeated);
  await assert.rejects(save({ ...refs[i], field: Object.keys(board.sheet.copy)[0] }), { status: 409 });
  await assert.rejects(save(refs[1 - i]), { status: 409 });
  assert.equal((await read(refs[1 - i].uid)).board, null);
  const newRefs=await Promise.all(["first","second"].map(id=>add({...doc,id,status:"试写新阵"})));
  const id=crypto.randomUUID();
  const create=topic=>createGuide(db,{...seed,id,topic},config);
  const j=await winner(create(newRefs[0]),create(newRefs[1]));
  assert.equal((await read(newRefs[j].uid)).board,id);
  assert.equal((await read(newRefs[1-j].uid)).board,null);
});
