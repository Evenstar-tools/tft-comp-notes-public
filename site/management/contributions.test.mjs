import { test } from "node:test";
import { registerHooks } from "node:module";
import assert from "node:assert/strict";
import { start } from "../pilot/runtime.mjs";
import { createGuide, createdBoard, createdList, edition } from "./authored.mjs";
import { context, feed, manageSave, manageState } from "./records.mjs";
import { authorDraftList, authorDraftState, createAuthorDraft, saveAuthorDraft } from "./contributions.mjs";
import { drain } from "./sample.mjs";

const meta={patch:{seasonId:edition,build:"test",label:"19.1",queue:1100,metaTftPatch:{patch:"19.1"},patchWindowDays:7,tierFilter:["diamond"]},
  ids:{jax:"jax",bard:"bard",galio:"galio"},itemIds:{emblem:"emblem"}};
const config={edition,build:"test",index:[],meta,categories:["八级运营"],aliases:{},names:{jax:"贾克斯",bard:"巴德",galio:"加里奥"},
  catalog:{live:true,units:["jax","bard","galio"],items:{sword:"completed",emblem:"emblem"}}};
const seed=()=>({id:crypto.randomUUID(),title:"爵士阵容",name:"八级",category:"八级运营",units:["jax","bard"]});
const job=(s,action="draft",notes="保护后排")=>({scope:s.board.scope,baseline:s.board.baseline,revision:s.revision,
  action,operation:crypto.randomUUID(),layout:{...(s.draft??s.current).layout,notes,copy:{...(s.draft??s.current).layout.copy,p_open:"前排先做防装"}}});
const rejects=(p,status)=>assert.rejects(p,e=>e.status===status);

test("private author drafts and direct publication",async t=>{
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

    const release=job(resumed,"publish","直发时确认");
    release.layout.copy.p_board="公开盘";
    const results=await Promise.all([save(a,id,release),save(a,id,release)]);
    assert.ok(results.every(x=>x.version===2));
    assert.equal(results.filter(x=>x.repeated).length,1);
    assert.ok(results.some(x=>x.queued));
    const published=await state(a,id), firstBoard=(await list(a))[0];
    assert.equal(firstBoard.unpublished,false);
    assert.equal(firstBoard.draft,false);
    assert.equal(firstBoard.submitted,false);
    assert.equal(published.revision,2);
    assert.equal(published.current.version,1);
    assert.equal(published.draft,null);
    assert.equal(published.board.unpublished,false);
    assert.deepEqual(published.current.layout,release.layout);
    const publicBody=await feed(db,edition), live=JSON.parse(publicBody).boards[id];
    assert.equal(live.scope,published.board.scope);
    assert.equal(live.version,published.current.version);
    assert.deepEqual({...live.layout,copy:live.created.copy},release.layout);
    assert.ok(!publicBody.includes(a.authorId)&&!publicBody.includes("保护后排")&&!publicBody.includes("爵士阵容"));
    assert.equal((await createdList(db)).length,1);
    const board=await createdBoard(db,id,config), ctx=await context(db,board);
    assert.deepEqual(board.sheet,release.layout);
    const received=await manageState(db,ctx);
    assert.equal(received.draft,null);
    assert.equal(received.board.unpublished,false);
    assert.deepEqual(received.current.layout,release.layout);
    assert.ok((await save(a,id,release)).repeated);
    assert.equal(published.job.attempt,0);
    await drain(db,id,async()=>Response.json({data:[{units_traits:"bard&galio|example",placement_count:[1,0,0,0,0,0,0,0],total_games:1}]}));
    const sample=(await state(a,id)).sample;
    assert.deepEqual(sample.counts,[1,0,0,0,0,0,0,0]);
    const privateChange=job(published,"draft","作者私下修改");
    await save(a,id,privateChange);
    const resumedAgain=await state(a,id);
    assert.deepEqual(resumedAgain.current.layout,release.layout);
    assert.deepEqual(resumedAgain.draft.layout,privateChange.layout);
    assert.equal((await list(a))[0].draft,true);
    assert.equal((await manageState(db,ctx)).draft,null);
    assert.ok(!(await feed(db,edition)).includes("作者私下修改"));
    const second=job(resumedAgain,"publish","再次发布");
    assert.equal((await save(a,id,second)).queued,false);
    const last=await state(a,id);
    assert.equal(last.current.version,2);
    assert.equal(last.revision,4);
    assert.equal(last.draft,null);
    assert.deepEqual(last.current.layout,second.layout);
    assert.deepEqual(last.sample,sample);
    assert.deepEqual(await list(b),[]);
    await rejects(state(b,id),404);
    await rejects(save(b,id,job(last,"publish")),404);
  });

  await t.test("an owner draft blocks publishing, not private saves, and a new public version requires confirmation",async()=>{
    const raw=seed(), {id}=raw;
    await createAuthorDraft(db,a,raw,config);
    await save(a,id,job(await state(a,id),"publish"));
    const board=await createdBoard(db,id,config);
    const ownerEdit=async(action,notes)=>{
      const ctx=await context(db,board), s=await manageState(db,ctx);
      await manageSave(db,ctx,job(s,action,notes),meta);
    };
    const original=await state(a,id);
    await ownerEdit("draft","站主未定稿");
    const blocked=await state(a,id);
    assert.equal(blocked.publishBlocked,true);
    assert.equal(blocked.draft,null);
    assert.ok(!JSON.stringify(blocked).includes("站主未定稿"));
    await rejects(save(a,id,{...job(blocked,"publish"),layout:blocked.current.layout}),409);
    await rejects(save(a,id,job(original,"publish","作者尝试替换")),409);
    await save(a,id,job(blocked,"draft","我的私稿"));
    const before=await state(a,id), ownerState=await manageState(db,await context(db,board));
    assert.equal(ownerState.draft.layout.notes,"站主未定稿");
    assert.ok(!JSON.stringify(ownerState).includes("我的私稿"));
    await ownerEdit("publish","站主新发布");
    await rejects(save(a,id,job(before,"publish","作者旧请求")),409);
    await rejects(save(a,id,job(before,"draft","作者旧请求")),409);
    const changed=await state(a,id);
    assert.equal(changed.current.layout.notes,"站主新发布");
    assert.equal(changed.publishBlocked,false);
    assert.equal(changed.draft.conflict,true);
    assert.equal(changed.draft.layout.notes,"我的私稿");
    await rejects(save(a,id,job(changed,"publish","作者未确认")),409);
    const keep=job(changed,"draft","我的私稿");
    await save(a,id,keep);
    const kept=await state(a,id);
    assert.equal(kept.draft.conflict,false);
    assert.notEqual(kept.board.baseline,changed.board.baseline);
    assert.equal(kept.draft.layout.notes,"我的私稿");
    assert.equal(kept.revision,changed.revision+1);
    await save(a,id,job(kept,"publish","作者已对照"));
    assert.equal((await state(a,id)).current.layout.notes,"作者已对照");
    await save(a,id,job(await state(a,id),"draft","将要丢弃"));
    await ownerEdit("publish","保留站主新版");
    const clash=await state(a,id);
    assert.equal(clash.draft.conflict,true);
    await save(a,id,{...job(clash),layout:clash.current.layout});
    const cleared=await state(a,id);
    assert.equal(cleared.draft,null);
    assert.equal(cleared.current.layout.notes,"保留站主新版");
    assert.equal((await list(a)).find(r=>r.id===id).draft,false);
  });

  await t.test("an owner commit between validation and the author batch wins without a partial write",async()=>{
    const raw=seed(), {id}=raw;
    await createAuthorDraft(db,a,raw,config);
    await save(a,id,job(await state(a,id),"publish"));
    const board=await createdBoard(db,id,config);
    for(const action of ["publish","draft"]){
      const s=await state(a,id), ctx=await context(db,board);
      const change=job(await manageState(db,ctx),action,"站主抢先保存"+action);
      let intervened=false;
      const raced={prepare:q=>db.prepare(q),batch:async statements=>{
        if(!intervened&&statements.length>3){
          intervened=true;
          await manageSave(db,ctx,change,meta);
        }
        return db.batch(statements);
      }};
      await rejects(saveAuthorDraft(raced,a,id,job(s,"publish","过期提交"),config),409);
      assert.ok(intervened);
      const latest=await manageState(db,await context(db,board));
      assert.equal((latest.draft??latest.current).layout.notes,change.layout.notes);
      assert.equal((await state(a,id)).revision,s.revision);
      assert.ok(!(await feed(db,edition)).includes("过期提交"));
    }
  });

  await t.test("a legacy handoff stays read-only without gaining control over the owner's copy",async()=>{
    const raw=seed(), {id}=raw;
    await createAuthorDraft(db,b,raw,config);
    await save(b,id,job(await state(b,id),"draft","旧交稿快照"));
    await db.prepare("UPDATE author_drafts SET submitted=1 WHERE id=?").bind(id).run();
    await createGuide(db,{...raw,title:"已交站主"},config);
    const locked=await state(b,id);
    assert.ok(locked.submitted);
    assert.equal(locked.draft.layout.notes,"旧交稿快照");
    for(const action of ["publish","draft"])await rejects(save(b,id,job(locked,action)),409);
    const ctx=await context(db,await createdBoard(db,id,config));
    await manageSave(db,ctx,job(await manageState(db,ctx),"publish","站主单独发布"),meta);
    assert.deepEqual(await state(b,id),locked);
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
    const submissions=[job(sa,"publish","甲发布"),job(sb,"publish","乙发布")];
    const results=await Promise.allSettled([save(a,id,submissions[0]),save(b,id,submissions[1])]);
    const winner=results.findIndex(r=>r.status==="fulfilled");
    assert.ok(winner>=0);
    assert.equal(results[1-winner].reason.status,409);
    assert.deepEqual((await createdBoard(db,id,config)).sheet,submissions[winner].layout);
    const other=[a,b][1-winner], left=await state(other,id);
    assert.equal(left.submitted,false);
    assert.equal(left.revision,0);
    assert.equal(left.board.unpublished,true);
    assert.equal(left.current.version,0);
    await rejects(save(other,id,job(left,"publish","再次争用")),409);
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
    for(const extra of [{action:"submit"},{action:"restore"},{action:"resolve"},{topic:{}},{target:4},
      {operation:upper},{revision:-1},{author:b.authorId},
      {layout:{...layout,notes:"<b>标记</b>"}},{layout:{...layout,review:{}}},{layout:{...layout,pieces:[]}}])
      await rejects(save(a,id,{...change,...extra}),400);
    await assert.rejects(save(a,id,{...change,action:"publish",layout:s.draft.layout}),/发布前/);
    await rejects(saveAuthorDraft(db,a,id,job(s,"publish"),{...config,meta:{...meta,ids:{}}}),400);
    await rejects(saveAuthorDraft(db,a,id,change,{...config,build:"new"}),409);
    await rejects(state(a,upper),400);
    await rejects(state({},id),403);
    const competing=await Promise.allSettled([save(a,id,change),save(a,id,job(s,"draft","另一窗口"))]);
    assert.equal(competing.filter(x=>x.status==="fulfilled").length,1);
    assert.equal(competing.find(x=>x.status==="rejected").reason.status,409);
    assert.equal((await state(a,id)).revision,1);
  });

  await t.test("existing boards and owner drafts cannot be replaced even between create and publish",async()=>{
    const raw=seed(), {id}=raw;
    const taken={...config,index:[{id,section:"existing"}]};
    await rejects(createAuthorDraft(db,a,raw,taken),409);
    const draft=await createAuthorDraft(db,a,raw,config), s=await state(a,id);
    const release=job(s,"publish");
    await rejects(saveAuthorDraft(db,a,id,release,taken),409);
    await rejects(saveAuthorDraft(db,a,id,release,{...config,index:[{id:"lv8",section:draft.section}]}),409);
    const old=seed(), privateBoard=await createAuthorDraft(db,b,old,config);
    await db.prepare("INSERT INTO edits(scope,rev,operation,action,source,layout,created) VALUES(?,1,?,'draft','{}','{}',0)")
      .bind([edition,privateBoard.section,old.id,"late"].join("/"),crypto.randomUUID()).run();
    await rejects(save(b,old.id,job(await state(b,old.id),"publish")),409);
    await createGuide(db,{...raw,title:"站主原稿"},config);
    await rejects(save(a,id,release),409);
    assert.equal((await createdBoard(db,id,config)).title,"站主原稿");
    assert.deepEqual(await state(a,id),s);
    const feedOnly=seed();
    await db.prepare("UPDATE feed SET body=json_set(body,?,json('{}')) WHERE edition=?")
      .bind('$.boards."'+feedOnly.id+'"',edition).run();
    const body=await feed(db,edition);
    await rejects(createAuthorDraft(db,a,feedOnly,config),409);
    assert.equal(await feed(db,edition),body);
  });

  await t.test("the database checks revocation after loading the snapshot and before writing",async()=>{
    for(const action of ["draft","publish"]){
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

  await t.test("the writer route cannot reach home settings, owner controls or another author's state",async()=>{
    const hooks=registerHooks({resolve(name,ctx,next){
      return next(name==="cloudflare:workers"?"data:text/javascript,export%20class%20WorkerEntrypoint%20{}":name,ctx);
    }});
    const {writerRoute}=await import("./authors.mjs").finally(()=>hooks.deregister());
    const user={...await writer("会话测试"),csrf:crypto.randomUUID()}, raw=seed(), {id}=raw;
    await db.prepare("INSERT INTO author_sessions(id,author,expires,csrf) VALUES(?,?,?,?)")
      .bind(crypto.randomUUID(),user.authorId,Date.now()+60000,user.csrf).run();
    const route=(path,input,opts={})=>writerRoute(new Request("https://local.test/api/"+path,input&&{
      method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(input)}),
      {DB:db,...opts},user,async(_env,file)=>({authoring:config,index:[],cohort:meta})[file]);
    for(const path of ["home","home/view","authors","inbox","research","search","check/"+id,"retry/"+id]){
      await rejects(route(path),403);
      await rejects(route(path,{action:"publish"}),403);
    }
    await rejects(route("create",raw,{WRITES_DISABLED:"1"}),403);
    assert.equal((await (await route("create",raw)).json()).id,id);
    assert.equal((await (await route("boards")).json()).length,1);
    const s=await (await route("state/"+id)).json();
    assert.ok(s.writable);
    await rejects(route("state/"+(await list(a))[0].id),404);
    await rejects(route("save/"+id,job(s),{WRITES_DISABLED:"1"}),403);
    assert.equal((await (await route("save/"+id,job(s))).json()).version,1);
    const saved=await state(user,id);
    assert.ok((await save(user,id,job(saved,"publish"))).queued);
    const published=await state(user,id);
    await db.prepare("DELETE FROM author_sessions WHERE author=?").bind(user.authorId).run();
    await rejects(route("save/"+id,job(published,"draft","旧口令保存")),409);
    await rejects(route("save/"+id,job(published,"publish","旧口令发布")),409);
    assert.deepEqual(await state(user,id),published);
    assert.ok(!(await feed(db,edition)).includes("旧口令"));
  });

  await t.test("a failure to queue a sample rolls back the publication and leaves the private revision editable",async()=>{
    const raw=seed(), {id}=raw;
    await createAuthorDraft(db,a,raw,config);
    const s=await state(a,id);
    const before=await feed(db,edition);
    await db.prepare("CREATE TRIGGER refuse_insert BEFORE INSERT ON collection BEGIN SELECT RAISE(ABORT,'test abort'); END").run();
    await assert.rejects(save(a,id,job(s,"publish")),/test abort/);
    assert.deepEqual(await state(a,id),s);
    assert.equal(await feed(db,edition),before);
    assert.equal(await db.prepare("SELECT 1 FROM author_publications WHERE id=?").bind(id).first(),null);
    await rejects(createdBoard(db,id,config),404);
    assert.equal((await save(a,id,job(s))).version,1);
  });
});
