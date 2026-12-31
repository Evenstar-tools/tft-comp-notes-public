import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { mkdtemp, writeFile, readFile, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { run } from "./guide-author.mjs";

// Disposable files and a Fetch stub only. No service, user profile or real credentials.
const origin="https://admin.tftnotes.com", edition="s19-live";
const initial={schema:"tft-guide-draft/v1",edition,category:"八级运营",title:"爵士后排",name:"八级",
  pieces:[{unitId:"TFT19_Bard",position:25,stars:2,items:["TFT_Item_SpearOfShojin"]},
    {unitId:"TFT19_Galio",position:2,stars:1,items:[]}],
  notes:"后排分开站。",opening:"有青龙刀先走法系。",play:"八级搜两星前排。",alternatives:"",
  review:{players:{examples:[{name:"PRIVATE_EXAMPLE"}]},warnings:["PRIVATE_REVIEW"]}};
const tok=()=>randomUUID()+randomUUID();
async function setup(t){
  const dir=await mkdtemp(fileURLToPath(new URL("./.author-test-",import.meta.url)));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const code="writer-"+randomUUID().replaceAll("-",""), key=join(dir,"作者.txt"), file=join(dir,"起稿.json");
  const out=join(dir,"编辑.json");
  const account={authorId:randomUUID(),authorName:"联调作者",csrf:tok()};
  const cookie="__Host-tft_position="+tok();
  const secrets=[code,cookie,cookie.split("=")[1],account.csrf,"PRIVATE_EXAMPLE","PRIVATE_REVIEW","PRIVATE_ERROR"];
  const safe=v=>!secrets.some(x=>String(v).includes(x));
  await writeFile(key,"\uFEFF我的云顶笔记\r\n"+code+"\r\n请妥善保存作者口令。\r\n");
  await writeFile(file,JSON.stringify(initial));
  const model={calls:[],jobs:[],failure:null,loggedIn:false};
  const reply=(obj,status=200,headers)=>Response.json(obj,{status,headers});
  const deny=status=>reply({error:"PRIVATE_ERROR "+code+account.csrf+cookie},status);
  const mock=async(url,init)=>{
    try{
      assert.ok(url.startsWith(origin+"/api/"));
      assert.equal(init.redirect,"error");
      const path=url.substring((origin+"/api/").length);
      model.calls.push(path);
      const headers=new Headers(init.headers);
      const body=init.body?JSON.parse(init.body):undefined;
      assert.equal(init.method,body?"POST":"GET");
      if(body){
        assert.equal(headers.get("origin"),origin);
        assert.equal(headers.get("content-type"),"application/json");
      }
      if(path==="login"){
        assert.ok(!model.loggedIn&&Object.keys(body).length===1&&body.code===code);
        assert.ok(!headers.has("cookie")&&!headers.has("x-csrf-token"));
        if(model.redirect)return new Response(null,{status:302,headers:{location:"https://invalid.example/"}});
        if(model.failLogin)return deny(401);
        model.loggedIn=true;
        return reply(model.owner?{csrf:account.csrf}:account,200,[["Set-Cookie","unrelated=ignored; Secure"],
          ["Set-Cookie",cookie+"; Path=/; HttpOnly; Secure; SameSite=Strict"]]);
      }
      assert.ok(model.loggedIn&&headers.get("cookie")===cookie);
      if(body)assert.ok(headers.get("x-csrf-token")===account.csrf&&safe(init.body));
      if(path==="logout"){
        model.loggedIn=false;
        return model.failedLogout?deny(500):reply({});
      }
      if(path==="session")return reply({...account,signedIn:true,...(model.mismatch?{authorId:randomUUID()}:{})});
      if(path==="boards")return reply(model.badList?[{...model.card,title:code}]:model.card?[model.card]:[]);
      if(path==="create"){
        assert.deepEqual(Object.keys(body).sort(),["draft","id"]);
        const {id,draft:d}=body;
        assert.ok(!("review" in d));
        const section="notes-bard-"+id.slice(0,8);
        const layout={pieces:d.pieces.map(p=>({...p,instanceId:randomUUID()})),conditions:[],notes:d.notes,
          copy:{p_title:d.title,p_board:d.name,p_play:d.play,p_open:d.opening,p_alt:d.alternatives}};
        model.card={id,section,title:d.title,name:d.name,unpublished:true,draft:true,submitted:false};
        model.state={board:{id,edition,section,build:"19.2b",team:{id,category:d.category},unpublished:true,
          baseline:"private-0",scope:[edition,"author",id,account.authorId].join("/")},
          revision:0,current:{version:0,layout,conflict:false},draft:{version:0,layout,conflict:false},
          writable:true,submitted:false,publishBlocked:false,csrf:account.csrf};
        return reply(model.card);
      }
      const s=model.state;
      if(path==="state/"+s?.board.id)return reply(s);
      if(path==="save/"+s?.board.id){
        assert.deepEqual(Object.keys(body).sort(),["action","baseline","layout","operation","revision","scope"]);
        assert.ok(body.scope===s.board.scope&&body.baseline===s.board.baseline&&body.revision===s.revision);
        assert.ok(/^[0-9a-f-]{36}$/.test(body.operation)&&!model.jobs.some(j=>j.operation===body.operation));
        model.jobs.push(body);
        if(model.reject)return deny(model.reject);
        if(model.network)throw new Error("PRIVATE_ERROR "+code+cookie+account.csrf);
        const {action,layout}=body;
        if(action==="draft"&&isDeepStrictEqual(layout,(s.draft??s.current).layout))return reply({version:s.revision,unchanged:true});
        s.revision++;
        if(action==="publish"){
          assert.deepEqual(layout,s.draft.layout);
          s.current={layout,version:s.current.version+1,conflict:false};
          s.board.scope=[edition,s.board.section,s.board.id,"late"].join("/");
          s.board.unpublished=false;
          s.draft=null;
        }else{
          assert.equal(action,"draft");
          s.draft={layout,version:s.revision,conflict:false};
        }
        s.board.baseline="next-"+s.revision;
        if(model.drift)s.current.layout.notes="另一版本";
        return reply({version:s.revision});
      }
      return deny(404);
    }catch(e){if(!model.network)model.failure=e;throw e}
  };
  t.after(()=>{assert.ok(!model.failure,"模拟协议断言失败");assert.equal(model.loggedIn,false)});
  async function call(...args){
    try{
      const value=await run([...args,"--code-file",key],{fetch:mock});
      assert.ok(safe(JSON.stringify(value)));
      return value;
    }catch(e){assert.ok(safe(e.message));throw e}
  }
  const make=()=>call("create",file);
  const get=async(id,target=out)=>{
    await call("get",id,"--out",target);
    const data=await readFile(target,"utf8");
    assert.ok(safe(data)&&!/authorId|scope|baseline|csrf|review|session|cookie/i.test(data));
    return JSON.parse(data);
  };
  const publish=(id,rev,title=initial.title)=>call("publish",id,"--confirm",title,"--revision",String(rev));
  return {call,make,publish,get,key,file,out,dir,model,code};
}

test("create, edit and publish a saved revision, then continue privately",async t=>{
  const {call,make,get,publish,model,out,dir}=await setup(t);
  assert.deepEqual(await call("whoami"),{role:"author",authorName:"联调作者"});
  assert.deepEqual((await call("list")).boards,[]);
  const {id,revision,hasDraft,published}=await make();
  assert.deepEqual([revision,hasDraft,published],[0,true,false]);
  assert.equal((await call("list")).boards[0].id,id);
  const edit=await get(id);
  assert.equal(edit.layout.copy.p_play,initial.play);
  await assert.rejects(get(id),/已存在/);
  assert.equal((await call("save",out)).action,"unchanged");
  edit.layout.notes="前排沉底应对刺客。";
  edit.layout.copy.p_title="爵士防突进";
  edit.layout.pieces[0].position=23;
  edit.layout.pieces.reverse();
  edit.layout.conditions=[{kind:"required",itemId:"emblem",recipientId:"TFT19_Galio"}];
  await writeFile(out,JSON.stringify(edit));
  const saved=await call("save",out);
  assert.deepEqual([saved.action,saved.revision,saved.publicVersion],["saved",1,0]);
  await assert.rejects(call("save",out),/已变更/);
  await assert.rejects(publish(id,0),/已变更/);
  await assert.rejects(publish(id,1),/标题/);
  assert.deepEqual(model.jobs.map(j=>j.action),["draft","draft"]);
  const result=await publish(id,1,saved.title);
  assert.deepEqual([result.action,result.hasDraft,result.revision,result.publicVersion],["published",false,2,1]);
  await assert.rejects(publish(id,2,saved.title),/没有已保存/);
  const nextFile=join(dir,"后续.json");
  const next=await get(id,nextFile);
  assert.equal(next.layout.pieces[0].position,23);
  next.layout.notes="仅保存新站位想法。";
  await writeFile(nextFile,JSON.stringify(next));
  const updated=await call("save",nextFile);
  assert.deepEqual([updated.hasDraft,updated.revision,updated.publicVersion],[true,3,1]);
  assert.equal(model.state.current.layout.notes,edit.layout.notes);
  assert.equal((await publish(id,3,updated.title)).publicVersion,2);
  assert.equal(model.calls.filter(p=>p==="login").length,model.calls.filter(p=>p==="logout").length);
});

test("new private revision zero can be explicitly published, never implicitly",async t=>{
  const {make,publish,model,call}=await setup(t);
  const {id}=await make();
  await assert.rejects(call("publish",id,"--confirm",initial.title),/--revision/);
  await assert.rejects(call("publish",id,"--revision","0"),/--confirm/);
  assert.equal(model.jobs.length,0);
  assert.equal((await publish(id,0)).revision,1);
  assert.equal(model.jobs[0].action,"publish");
});

test("reject unsupported credentials, arguments and unsafe inputs before login",async t=>{
  const {code,call,key,model,make,file}=await setup(t);
  for(const args of [["whoami","--url","https://invalid.example"],["list","--code",code],["get","../home","--out","tmp.json"],
    ["list","--code-file",key],["home"],["save",file],["publish",randomUUID(),"--revision","-1","--confirm","阵容"]])
    await assert.rejects(call(...args));
  await writeFile(file,JSON.stringify({...initial,pieces:[{...initial.pieces[0],private:code}]}));
  await assert.rejects(make());
  await writeFile(file,JSON.stringify({...initial,notes:code}));
  await assert.rejects(make(),/凭据/);
  for(const invalid of ["owner",code+"\n"+code,"口令 "+code,code.toUpperCase(),code.slice(0,-1)]){
    await writeFile(key,invalid);
    await assert.rejects(call("list"),/TXT/);
  }
  assert.equal(model.calls.length,0);
});

test("reject non-author, changed session, redirect, failure and sensitive output",async t=>{
  const {call,model,make,key,code}=await setup(t);
  await writeFile(key,"云顶笔记｜另一位作者的作者口令\r\n\r\n"+code+"\r\n");
  await assert.rejects(make(),/作者名与登录身份不符/);
  assert.deepEqual(model.calls,["login","logout"]);
  model.calls.length=0;
  await writeFile(key,"云顶笔记｜联调作者的作者口令\n"+code+"\n");
  model.owner=true;
  await assert.rejects(call("list"),/作者身份/);
  assert.deepEqual(model.calls,["login","logout"]);
  model.owner=false;model.mismatch=true;
  await assert.rejects(call("list"),/登录核验/);
  model.mismatch=false;model.redirect=true;
  await assert.rejects(call("list"),/跳转/);
  model.redirect=false;model.failLogin=true;
  await assert.rejects(call("list"),/口令/);
  model.failLogin=false;await make();
  model.badList=true;
  await assert.rejects(call("list"),/凭据/);
  model.failedLogout=true;
  await assert.rejects(call("list"),/凭据.*退出登录/);
  assert.match((await call("whoami")).warning,/退出登录/);
});

test("respect public changes, owner drafts, frozen handoffs, piece identities and private conflicts",async t=>{
  const {make,get,publish,call,model,out,dir}=await setup(t);
  const {id}=await make(), s=model.state;
  const edit=await get(id);
  edit.layout.pieces[0].instanceId=randomUUID();
  await writeFile(out,JSON.stringify(edit));
  await assert.rejects(call("save",out),/身份/);
  s.submitted=true;
  await assert.rejects(publish(id,0),/只读/);
  s.submitted=false;s.writable=false;
  await assert.rejects(call("save",out),/只读/);
  s.writable=true;s.publishBlocked=true;
  await assert.rejects(publish(id,0),/站主/);
  s.publishBlocked=false;s.draft.conflict=true;
  await assert.rejects(publish(id,0),/已变更/);
  await assert.rejects(call("save",out),/已变更/);
  s.draft.conflict=false;s.board.build="19.3";
  await assert.rejects(call("save",out),/已变更/);
  s.draft.layout.copy.p_open="";
  await assert.rejects(publish(id,0),/开局/);
  assert.equal(model.jobs.length,0);
  s.draft.layout.copy.p_open=initial.opening;
  await publish(id,0);
  const current=join(dir,"已发布.json");
  await get(id,current);
  s.draft={layout:structuredClone(s.current.layout),version:s.revision,conflict:false};
  await assert.rejects(publish(id,s.revision),/无需再次发布/);
  s.draft=null;
  s.current.version++;
  await assert.rejects(call("save",current),/已变更/);
  assert.equal(model.jobs.length,1);
});

test("no automatic retry, credential leak or false success on network, server conflict or readback drift",async t=>{
  const {make,publish,model}=await setup(t);
  const {id}=await make();
  model.reject=409;
  await assert.rejects(publish(id,0),/已变更/);
  model.reject=0;model.network=true;
  await assert.rejects(publish(id,0),/网络/);
  model.network=false;model.drift=true;
  await assert.rejects(publish(id,0),/回读/);
  assert.equal(model.jobs.length,3);
  assert.equal(model.calls.at(-1),"logout");
});
