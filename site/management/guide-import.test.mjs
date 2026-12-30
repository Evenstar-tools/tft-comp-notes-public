import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { checkedGuideDraft, guideDraftCategories } from "../domain/guide-draft.ts";
import { start } from "../pilot/runtime.mjs";
import { boardsForBuild } from "./catalog.mjs";
import { createGuideDraft } from "./guide-draft.mjs";
import { prepareSeed, createGuide, createdBoard, createdList } from "./authored.mjs";
import { context, feed, manageSave, manageState } from "./records.mjs";

const catalog = await boardsForBuild();
const { rules, meta } = catalog;
const config = { edition: meta.patch.seasonId, build: meta.patch.build, catalog: rules,
  names: Object.fromEntries(rules.units.map(u => [u,u])), aliases: {}, categories: guideDraftCategories };
const input = JSON.parse(await readFile(new URL("guide-draft.example.json", import.meta.url), "utf8"));
const cli = await createGuideDraft(input, { catalog });
const { review, ...draft } = checkedGuideDraft(JSON.parse(JSON.stringify(cli)), rules);

test("CLI preview validates private data and the Worker rejects it, malformed boards and attempts to update or publish", () => {
  const id = crypto.randomUUID();
  const [first, second, ...rest] = draft.pieces;
  const manual = {id, title:draft.title, name:draft.name, category:draft.category, units:draft.pieces.map(p => p.unitId)};
  assert.ok(review);
  assert.throws(() => checkedGuideDraft({...draft, review:{...review, winRate:101}}, rules));
  assert.throws(() => checkedGuideDraft({...draft, review:{...review, players:{internal:"private"}}}, rules));
  for (const bad of [
    {id, draft:cli}, {id, draft, topic:{}}, {id, draft, units:manual.units}, {id, draft, action:"publish"},
    {...manual, action:"publish"}, {...manual, draft}, {...manual, notes:"私有资料"}, {id:[id], draft},
    ...[null, {...draft, schema:"v2"}, {...draft, edition:"s18-live"}, {...draft, category:"任意"},
      {...draft, id}, {...draft, internal:"private"}, {...draft, copy:{p_open:"替换"}},
      {...draft, title:" "}, {...draft, opening:"https://example.invalid/x"}, {...draft, play:"<b>换人</b>"},
      {...draft, notes:"站主备注：这是内部资料"}, {...draft, title:"均名 3.45"}, {...draft, alternatives:"x".repeat(301)},
      {...draft, pieces:[]}, {...draft, pieces:[null]}, {...draft, pieces:[first,first]},
      {...draft, pieces:[{...first,unitId:"akali-kda"},{...second,unitId:"akali-true-damage"}]},
      {...draft, pieces:[...draft.pieces,{...first,unitId:"baron-nashor",position:0}]},
      ...[{position:second.position}, {position:28}, {position:-1}, {position:1.5}, {unitId:second.unitId},
        {unitId:"unknown"}, {stars:4}, {items:["unknown"]}, {items:["__proto__"]}, {items:[1]},
        {items:Array(4).fill(second.items[0])}, {instanceId:id}, {alternate:{}}]
        .map(change => ({...draft, pieces:[{...first,...change},second,...rest]})),
    ].map(value => ({id, draft:value})),
  ]) assert.throws(() => prepareSeed(bad, config), { status:400 });
  assert.equal(prepareSeed({id,draft:{...draft,notes:"",opening:""}}, config).sheet.notes, "");
});

test("confirmed import creates one private board, preserving positions, stars, items and prose through save and publish", async t => {
  const {db,mf} = await start({ui:false, sockets:false});
  t.after(() => mf.dispose());
  const id = crypto.randomUUID();
  const create = data => createGuide(db, {id, draft:data}, config);
  const seed = await create(draft);
  assert.ok(seed.unpublished);
  const board = await createdBoard(db,id,config);
  assert.deepEqual(await create(draft), seed);
  for (const change of [{notes:"改过的说明"}, {play:"改过的节奏"},
    {pieces:draft.pieces.map((p,i) => i ? p : {...p,position:0,stars:3})}]) {
    await assert.rejects(create({...draft,...change}), {status:409});
  }
  assert.equal((await createdList(db)).length,1);
  assert.deepEqual((await createdBoard(db,id,config)).sheet,board.sheet);
  const ctx = await context(db,board);
  const {draft:saved,job} = await manageState(db,ctx);
  assert.equal(saved.version,0);
  assert.ok(!job);
  assert.deepEqual(saved.layout.pieces.map(({instanceId,...p}) => p),draft.pieces);
  assert.equal(new Set(saved.layout.pieces.map(p => p.instanceId)).size,draft.pieces.length);
  assert.equal(saved.layout.notes,draft.notes);
  assert.deepEqual(saved.layout.copy,{p_title:draft.title,p_board:draft.name,p_open:draft.opening,p_play:draft.play,p_alt:draft.alternatives});
  assert.deepEqual(JSON.parse(await feed(db,config.edition)).boards,{});
  const save = (action,revision) => manageSave(db,ctx,{scope:board.scope,baseline:ctx.board.baseline,
    operation:crypto.randomUUID(), action, revision, layout:saved.layout},meta);
  assert.deepEqual(await save("draft",0),{version:0,unchanged:true});
  assert.deepEqual(JSON.parse(await feed(db,config.edition)).boards,{});
  assert.equal((await save("publish",0)).queued,true);
  const raw = await feed(db,config.edition);
  assert.ok(!raw.includes(review.source));
  assert.ok(!raw.includes('"review"'));
  const release = JSON.parse(raw).boards[id];
  assert.deepEqual(release.created.copy,saved.layout.copy);
  assert.deepEqual(release.layout.pieces,saved.layout.pieces);
  assert.equal(release.sample,null);
});
