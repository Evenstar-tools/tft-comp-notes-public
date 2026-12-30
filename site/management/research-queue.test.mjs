import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createGuide, createdBoard } from "./authored.mjs";
import { context, manageSave } from "./records.mjs";
import { drain } from "./sample.mjs";
import { researchQueue } from "./research-queue.mjs";

const edition="s19-live", build="6179554", patch="19.2b";
const config={edition,build,names:{vayne:"薇恩",braum:"布隆",gnar:"纳尔"},aliases:{vayne:"vayne"},
  itemNames:{crest:"花式射手纹章",glove:"拳套",artifact:"神器"},categories:["八级运营"],
  catalog:{live:true,units:["vayne","braum","gnar"],items:{crest:"emblem",glove:"component",artifact:"artifact"}},
  meta:{patch:{build,seasonId:edition,label:patch,queue:"1100",metaTftPatch:{patch:"19.2",bPatch:"b"},
    tierFilter:["MASTER","DIAMOND"],patchWindowDays:30,effectiveAt:new Date(Date.now()-86400000).toISOString()},
    ids:{vayne:"DA_Vayne19",braum:"DA_Braum19",gnar:"DA_Gnar19"},itemIds:{crest:"UPSTREAM",artifact:"DA_Special"}},
  researchTraits:{units:[{id:"vayne",nameEn:"Vayne",traits:["trickshot"]},{id:"braum",nameEn:"Braum",traits:[]}],
    traits:[{id:"trickshot",name:"花式射手",thresholds:[2,4]}],items:[{id:"crest",traitId:"trickshot"}]}};

// Execute the actual authoring and feed SQL against an isolated in-memory copy of the project schema.
async function fixture(t) {
  const store=new DatabaseSync(":memory:");
  t.after(()=>store.close());
  store.exec(readFileSync(new URL("../pilot/schema.sql",import.meta.url),"utf8"));
  const db={
    prepare(sql) {
      const stmt=store.prepare(sql);
      return {bind:(...args)=>({
        read:/^\s*SELECT/i.test(sql),first:()=>stmt.get(...args)??null,
        all:()=>({results:stmt.all(...args)}),run:()=>({meta:stmt.run(...args)}),
      })};
    },
    batch:statements=>statements.map(s=>s.read?s.all():s.run()),
  };
  const id=crypto.randomUUID();
  await createGuide(db,{id,title:"私稿标题",name:"私稿盘名",category:"八级运营",units:["vayne","braum"]},config);
  const board=await createdBoard(db,id,config);
  const layout=structuredClone(board.sheet);
  layout.copy.p_title="花式薇恩";
  layout.copy.p_board="护卫";
  layout.notes="不要把正文或内部资料交给巡查。";
  layout.copy.p_open="开局观察前排。";
  layout.pieces[0].items=["glove"];
  layout.pieces[1].items=["crest"];
  layout.conditions=[{kind:"required",itemId:"crest",recipientId:"braum"},
    {kind:"option",itemId:"artifact",recipientId:"vayne"}];
  async function save(action, sheet=layout, revision=0) {
    const ctx=await context(db,board);
    return manageSave(db,ctx,{scope:board.scope,operation:crypto.randomUUID(),revision,
      baseline:ctx.board.baseline,action,layout:sheet},config.meta);
  }
  async function row(options=config) {
    store.exec("PRAGMA query_only=ON");
    try {
      const rows=await researchQueue(db,options);
      assert.equal(rows.length,1);
      assert.doesNotMatch(JSON.stringify(rows),/私稿|正文|内部资料|开局观察|query|signature|unit_unique|DA_Vayne|UPSTREAM|operation|csrf|token|instanceId|recipientId/);
      return rows[0];
    } finally {store.exec("PRAGMA query_only=OFF");}
  }
  function update(fn) {
    const data=JSON.parse(store.prepare("SELECT body FROM feed WHERE edition=?").get(edition).body);
    fn(data.boards[id]);
    store.prepare("UPDATE feed SET body=? WHERE edition=?").run(JSON.stringify(data),edition);
  }
  return {db,store,id,row,layout,update,save};
}

test("private seeds and later drafts never replace the published roster or disclose their text",async t=>{
  const {store,save,layout,row,id}=await fixture(t);
  store.prepare("INSERT INTO authored(id,edition,section,title,name,heroes,category,sheet,created) "+
    "VALUES('old','s18-live','old','往季私稿','旧盘','旧英雄','旧分类','{}',1)").run();
  store.prepare("INSERT INTO author_drafts(author,edition,id,section,title,name,heroes,category,seed,sheet,created,updated) "+
    "VALUES('private-author',?,'not-submitted','unsubmitted','作者私稿','私稿盘名','私稿阵容','私稿分类','{}','{}',2,2)").run(edition);
  const seed=await row();
  assert.equal(seed.status,"unpublished");
  assert.equal(seed.id,id);
  assert.deepEqual(seed.roster,[]);
  assert.equal(seed.games,null);
  assert.equal(seed.version,0);
  await save("publish");
  const current=await row();
  assert.equal(current.status,"pending");
  assert.equal(current.id,id);
  assert.equal(current.title,"花式薇恩");
  assert.equal(current.name,"护卫");
  assert.equal(current.version,1);
  assert.deepEqual(current.roster,["薇恩","布隆"]);
  assert.deepEqual(current.conditions,["布隆携带花式射手纹章"]);
  assert.deepEqual(current.traits,["2花式射手"]);
  assert.equal(current.level,2);
  const edited=structuredClone(layout);
  edited.copy.p_title="未提交的私稿";
  edited.pieces[0].unitId="gnar";
  edited.conditions[1].recipientId="gnar";
  await save("draft",edited,1);
  assert.deepEqual(await row(),current);
  const legacy=await row({...config,researchTraits:undefined,itemNames:undefined});
  assert.deepEqual(legacy.traits,[]);
  assert.deepEqual(legacy.conditions,["布隆携带crest"]);
  store.prepare("UPDATE collection SET failed=1 WHERE id=?").run(id);
  assert.equal((await row()).status,"retry");
  store.prepare("UPDATE collection SET rev=2 WHERE id=?").run(id);
  assert.equal((await row()).status,"stale");
  store.prepare("DELETE FROM collection WHERE id=?").run(id);
  assert.equal((await row()).status,"unavailable");
});

test("exact zeros, low samples and full samples use eight buckets and preserve true zero win rates",async t=>{
  const {db,id,save,row,update}=await fixture(t);
  await save("publish");
  await drain(db,id,async()=>Response.json({data:[]}));
  const empty=await row();
  assert.deepEqual([empty.status,empty.games,empty.mean,empty.top4Rate,empty.winRate],["empty",0,null,null,null]);
  for (const games of [1,49,50,99,100]) {
    update(b=>{b.sample.counts=[0,1,0,0,0,0,0,games-1];});
    const result=await row();
    assert.equal(result.status,games<100?"low":"ready");
    assert.equal(result.games,games);
    assert.equal(result.mean,games<50?null:(2+8*(games-1))/games);
    assert.equal(result.top4Rate,games<50?null:1/games);
    assert.equal(result.winRate,games<50?null:0);
    assert.ok(result.sampledAt>0 && result.publishedAt>0);
  }
  for (const counts of [[0],[-1,0,0,0,0,0,0,1],Array(8).fill(2**53)]) {
    update(b=>{b.sample.counts=counts;});
    assert.equal((await row()).status,"unavailable");
    assert.equal((await row()).games,null);
  }
});

test("wrong cohort, release, collector identity, roster or bound item cannot inherit a sample",async t=>{
  const {db,id,save,row,store,update}=await fixture(t);
  await save("publish");
  await drain(db,id,async()=>Response.json({data:[{units_traits:"DA_Braum19&DA_Vayne19|traits",placement_count:[100,0,0,0,0,0,0,0]}]}));
  assert.equal((await row()).status,"ready");
  const original=store.prepare("SELECT body FROM feed").get().body;
  for (const change of [
    b=>{b.version++;},b=>{b.scope+="x";},b=>{b.build="old";},b=>{b.sample.patch="19.2a";},
    b=>{b.sample.build="old";},b=>{b.sample.at=1;},b=>{b.signature="other";},
    b=>{b.layout.pieces[0].unitId="gnar";b.layout.conditions[1].recipientId="gnar";},
    b=>{b.layout.conditions[1].kind="required";},
  ]) {
    update(change);
    const r=await row();
    assert.deepEqual([r.status,r.games,r.mean,r.top4Rate,r.winRate],["stale",null,null,null,null]);
    store.prepare("UPDATE feed SET body=?").run(original);
  }
  assert.equal((await row({...config,meta:undefined})).status,"unavailable");
  assert.equal((await row({...config,meta:{...config.meta,patch:{...config.meta.patch,patchWindowDays:1}}})).status,"stale");
});
