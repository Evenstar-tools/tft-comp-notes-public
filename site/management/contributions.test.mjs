import { test } from "node:test";
import assert from "node:assert/strict";
import { start } from "../pilot/runtime.mjs";
import { createGuide, createdBoard, createdList, edition } from "./authored.mjs";
import { context, feed, manageSave, manageState } from "./records.mjs";
import { authorDraftList, authorDraftState, createAuthorDraft, saveAuthorDraft } from "./contributions.mjs";

const config={edition,build:"test",index:[],categories:["八级运营"],aliases:{},names:{jax:"贾克斯",bard:"巴德",galio:"加里奥"},
  catalog:{live:true,units:["jax","bard","galio"],items:{sword:"completed",emblem:"emblem"}}};
const seed=()=>({id:crypto.randomUUID(),title:"爵士阵容",name:"八级",category:"八级运营",units:["jax","bard"]});
const job=(s,action="draft",notes="保护后排")=>({scope:s.board.scope,baseline:s.board.baseline,revision:s.revision,
  action,operation:crypto.randomUUID(),layout:{...s.draft.layout,notes,copy:{...s.draft.layout.copy,p_open:"前排先做防装"}}});
const rejects=(p,status)=>assert.rejects(p,e=>e.status===status);

test("private author drafts and the one-way owner handoff",async t=>{
  // Use the project's isolated D1 schema without bundling the UI or reading any live board.
  const stub='export default {fetch(){return new Response(null,{status:404})}}';
  const owner='import {WorkerEntrypoint} from "cloudflare:workers";export class PublishedPositions extends WorkerEntrypoint{};'+stub;
  const {db,mf}=await start({board:{},ui:false,sockets:false,compiled:[owner,stub]});
  t.after(()=>mf.dispose());
  const writer=async name=>{
    const authorId=crypto.randomUUID();
    await db.prepare("INSERT INTO authors(id,name,created) VALUES(?,?,0)").bind(authorId,name).run();
    return {authorId};
  };
  const a=await writer("甲"), b=await writer("乙");
  const state=(user,id)=>authorDraftState(db,user,id,config);
  const save=(user,id,input)=>saveAuthorDraft(db,user,id,input,config);
  const list=user=>authorDraftList(db,user,config);

  await t.test("only the author sees the latest saved sheet, including after an idempotent create retry",async()=>{
    const raw=seed(), {id}=raw;
    const first=await createAuthorDraft(db,a,raw,config);
    assert.deepEqual(await createAuthorDraft(db,a,raw,config),first);
    await rejects(createAuthorDraft(db,a,{...raw,title:"别的稿件"},config),409);
    assert.deepEqual(await list(b),[]);
    await rejects(state(b,id),404);
    const s=await state(a,id);
    assert.equal(s.board.created,true);
    assert.equal(s.submitted,false);
    const write=job(s);
    write.layout.copy.p_title="保存后改标题";
    write.layout.pieces[0]={...write.layout.pieces[0],unitId:"galio",items:["sword"],position:21,stars:3};
    write.layout.conditions=[{kind:"required",recipientId:"galio",itemId:"emblem"}];
    assert.equal((await save(a,id,write)).version,1);
    assert.ok((await save(a,id,write)).repeated);
    await rejects(save(a,id,{...write,layout:{...write.layout,notes:"不同内容"}}),409);
    await rejects(save(a,id,job(s)),409);
    assert.equal((await createAuthorDraft(db,a,raw,config)).title,write.layout.copy.p_title);
    assert.equal((await list(a))[0].heroes,"加里奥 巴德");
    const resumed=await state(a,id);
    assert.deepEqual(resumed.draft.layout,write.layout);
    assert.equal((await save(a,id,job(resumed))).unchanged,true);
    assert.deepEqual(await createdList(db),[]);
    assert.deepEqual(JSON.parse(await feed(db,edition)),{boards:{},stories:{}});

    const submit=job(resumed,"submit","交稿当次修改");
    submit.layout.copy.p_board="交稿盘";
    const results=await Promise.all([save(a,id,submit),save(a,id,submit)]);
    assert.ok(results.every(x=>x.version===2&&x.submitted));
    assert.equal(results.filter(x=>x.repeated).length,1);
    assert.equal((await list(a))[0].submitted,true);
    const locked=await state(a,id);
    assert.deepEqual(locked.draft.layout,submit.layout);
    assert.equal(locked.submitted,true);
    await rejects(save(a,id,job(locked)),409);
    await rejects(save(a,id,job(locked,"submit")),409);
    assert.equal((await createdList(db)).length,1);
    const board=await createdBoard(db,id,config), ctx=await context(db,board);
    const received=await manageState(db,ctx);
    assert.ok(received.board.unpublished);
    assert.equal(received.board.name,"交稿盘");
    assert.deepEqual(received.draft.layout,submit.layout);
    assert.deepEqual(JSON.parse(await feed(db,edition)),{boards:{},stories:{}});
    assert.equal(await db.prepare("SELECT 1 FROM collection WHERE id=?").bind(id).first(),null);
    await manageSave(db,ctx,job(received,"draft","站主私下修改"));
    assert.equal((await manageState(db,ctx)).draft.layout.notes,"站主私下修改");
    assert.deepEqual(await state(a,id),locked);
    assert.ok((await save(a,id,submit)).repeated);
  });

  await t.test("same id, different writers can neither read nor overwrite each other's work",async()=>{
    const raw=seed(), {id}=raw;
    await Promise.all([createAuthorDraft(db,a,raw,config),createAuthorDraft(db,b,{...raw,title:"乙稿"},config)]);
    const [sa,sb]=await Promise.all([state(a,id),state(b,id)]);
    assert.notEqual(sa.board.scope,sb.board.scope);
    assert.equal(sa.draft.layout.copy.p_title,raw.title);
    assert.equal(sb.draft.layout.copy.p_title,"乙稿");
    await rejects(save(a,id,job(sb)),400);
    await rejects(save(a,id,{...job(sa),layout:sb.draft.layout}),400);
    const submissions=[job(sa,"submit","甲的交稿"),job(sb,"submit","乙的交稿")];
    const results=await Promise.allSettled([save(a,id,submissions[0]),save(b,id,submissions[1])]);
    const winner=results.findIndex(r=>r.status==="fulfilled");
    assert.ok(winner>=0);
    assert.equal(results[1-winner].reason.status,409);
    assert.deepEqual((await createdBoard(db,id,config)).sheet,submissions[winner].layout);
    const other=[a,b][1-winner], left=await state(other,id);
    assert.equal(left.submitted,false);
    assert.equal(left.revision,0);
    assert.ok((await save(other,id,job(left))).version);
    assert.deepEqual((await createdBoard(db,id,config)).sheet,submissions[winner].layout);
  });

  await t.test("reject foreign actions, invalid sheet, stale build and competing edits",async()=>{
    const raw=seed(), {id}=raw;
    const upper="AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA";
    for(const extra of [{topic:null},{action:"publish"},{author:b.authorId},{id:upper}])
      await rejects(createAuthorDraft(db,a,{...raw,...extra},config),400);
    await createAuthorDraft(db,a,raw,config);
    const s=await state(a,id), change=job(s), layout=change.layout;
    for(const extra of [{action:"publish"},{action:"restore"},{action:"resolve"},{topic:{}},{target:4},
      {operation:upper},{revision:-1},{author:b.authorId},
      {layout:{...layout,notes:"<b>标记</b>"}},{layout:{...layout,review:{}}},{layout:{...layout,pieces:[]}}])
      await rejects(save(a,id,{...change,...extra}),400);
    await assert.rejects(save(a,id,{...change,action:"submit",layout:s.draft.layout}),/交稿前/);
    await rejects(saveAuthorDraft(db,a,id,change,{...config,build:"new"}),409);
    await rejects(state(a,upper),400);
    await rejects(state({},id),403);
    const competing=await Promise.allSettled([save(a,id,change),save(a,id,job(s,"draft","另一窗口"))]);
    assert.equal(competing.filter(x=>x.status==="fulfilled").length,1);
    assert.equal(competing.find(x=>x.status==="rejected").reason.status,409);
    assert.equal((await state(a,id)).revision,1);
  });

  await t.test("existing boards and owner drafts cannot be replaced even between create and submit",async()=>{
    const raw=seed(), {id}=raw;
    const taken={...config,index:[{id,section:"existing"}]};
    await rejects(createAuthorDraft(db,a,raw,taken),409);
    const draft=await createAuthorDraft(db,a,raw,config), s=await state(a,id);
    const submit=job(s,"submit");
    await rejects(saveAuthorDraft(db,a,id,submit,taken),409);
    await rejects(saveAuthorDraft(db,a,id,submit,{...config,index:[{id:"lv8",section:draft.section}]}),409);
    const old=seed(), privateBoard=await createAuthorDraft(db,b,old,config);
    await db.prepare("INSERT INTO edits(scope,rev,operation,action,source,layout,created) VALUES(?,1,?,'draft','{}','{}',0)")
      .bind([edition,privateBoard.section,old.id,"late"].join("/"),crypto.randomUUID()).run();
    await rejects(save(b,old.id,job(await state(b,old.id),"submit")),409);
    await createGuide(db,{...raw,title:"站主原稿"},config);
    await rejects(save(a,id,submit),409);
    assert.equal((await createdBoard(db,id,config)).title,"站主原稿");
    assert.deepEqual(await state(a,id),s);
    const feedOnly=seed(), body=JSON.stringify({boards:{[feedOnly.id]:{}},stories:{}});
    await db.prepare("INSERT INTO feed(edition,body) VALUES(?,?)").bind(edition,body).run();
    await rejects(createAuthorDraft(db,a,feedOnly,config),409);
    assert.equal(await feed(db,edition),body);
  });

  await t.test("the database checks revocation after loading the snapshot and before writing",async()=>{
    for(const action of ["draft","submit"]){
      const user=await writer(action), raw=seed(), {id}=raw;
      await createAuthorDraft(db,user,raw,config);
      const s=await state(user,id);
      const revoked={prepare:q=>db.prepare(q),batch:async statements=>{
        await db.prepare("UPDATE authors SET revoked=1 WHERE id=?").bind(user.authorId).run();
        return db.batch(statements);
      }};
      await rejects(saveAuthorDraft(revoked,user,id,job(s,action),config),403);
      await rejects(createAuthorDraft(db,user,seed(),config),403);
      await rejects(state(user,id),403);
      await rejects(list(user),403);
      assert.deepEqual(await db.prepare("SELECT rev,submitted FROM author_drafts WHERE id=?").bind(id).first(),{rev:0,submitted:null});
      await rejects(createdBoard(db,id,config),404);
    }
  });

  await t.test("a failed insert leaves the private revision editable",async()=>{
    const raw=seed(), {id}=raw;
    await createAuthorDraft(db,a,raw,config);
    const s=await state(a,id);
    await db.prepare("CREATE TRIGGER refuse_insert BEFORE INSERT ON authored BEGIN SELECT RAISE(ABORT,'test abort'); END").run();
    await assert.rejects(save(a,id,job(s,"submit")),/test abort/);
    assert.deepEqual(await state(a,id),s);
    await rejects(createdBoard(db,id,config),404);
    assert.equal((await save(a,id,job(s))).version,1);
  });
});
