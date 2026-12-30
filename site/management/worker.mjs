import { WorkerEntrypoint } from "cloudflare:workers";
import { body, json, authenticate, serve } from "../pilot/admin.mjs";
import { Problem } from "../pilot/storage.mjs";
import { manageState, manageSave, context, feed } from "./records.mjs";
import { collect, queryFor, drain } from "./sample.mjs";
import {createGuide,createdList,createdBoard,edition as authoredEdition} from "./authored.mjs";
import { homeState,saveHome } from "./home.mjs";
import { ownerBrief } from "./topic-insights.mjs";
import { topics,saveTopic,discoveries } from "./inbox.mjs";
import { acceptScout, lastRuns } from "./topic-sync.mjs";
import { refreshTopics } from "./topic-refresh.mjs";
import { requireDailyJob } from "./daily-delivery.mjs";
import { authorsRoute, writerRoute } from "./authors.mjs";
import { researchQueue } from "./research-queue.mjs";
import schema from "../pilot/schema.sql";

let initialized;
async function ready(env) {
  if(!env.DB||!env.SESSION_SECRET||!env.OWNER_ACCESS_CODE) throw new Problem(503,"暂未开放登录。");
  initialized??=env.DB.batch(schema.split(";").map(s=>s.trim()).filter(Boolean).map(s=>env.DB.prepare(s)))
    .catch(e=>{initialized=undefined;throw e});
  await initialized;
}

// Only this read-only class is bound on the visitor Worker.
export class PublishedGuides extends WorkerEntrypoint {
  async releases(edition) {
    if(this.env.READS_DISABLED==="1"||edition!=="s19-live") throw Error("unavailable");
    await ready(this.env);
    return feed(this.env.DB,edition);
  }
}

async function source(env,file) {
  const path="/_tft/source/"+file+".json";
  const r=env.LOCAL_SOURCE==="1" ? await env.ASSETS.fetch(env.ADMIN_ORIGIN+path) :
    await fetch(env.GUEST_ORIGIN+path,{redirect:"manual",signal:AbortSignal.timeout(5000),cache:"no-store"});
  if(!r.ok||!r.headers.get("content-type")?.includes("json")){
    // An unknown deep link is not an outage. If the public catalogue still
    // contains the board, keep the normal retryable error for a missing asset.
    if(file.startsWith("board-") && (r.status===404 || r.ok)){
      const id=file.slice(6), index=await source(env,"index");
      if(Array.isArray(index)&&!index.some(b=>b.id===id))throw new Problem(404,"找不到这张棋盘，请重新选择。");
    }
    throw new Problem(503,"公开底稿尚未就绪，请稍后再试。");
  }
  return r.json();
}

async function route(req,env,ctx) {
  const url=new URL(req.url),path=url.pathname;
  if(url.origin!==env.ADMIN_ORIGIN) throw new Problem(403,"入口无效。");
  if(req.method==="GET"&&!path.startsWith("/api/")){
    if(path!=="/"&&!/^\/guides\/[a-zA-Z0-9_-]+\/?$/.test(path)&&!/^\/(favicon.svg|app\.(css|js)|assets\/[\w./%-]+\.(jpg|webp|avif|svg|png))$/.test(path))
      throw new Problem(404,"找不到该页面。");
    return serve(req,env,path.startsWith("/guides/")||path==="/");
  }
  if(path==="/api/inbox/daily"){
    if(env.WRITES_DISABLED==="1"||env.TOPIC_SYNC_DISABLED==="1")throw new Problem(503,"选题同步暂停。");
    await requireDailyJob(req);
    const raw=await body(req,384000);
    await ready(env);
    const [config,{patch}]=await Promise.all([source(env,"authoring"),source(env,"refresh-window")]);
    await acceptScout(env.DB,config,patch,raw);
    // The runner never receives private counts, board IDs, or editorial state.
    return new Response(null,{status:204,headers:{"Cache-Control":"private, no-store"}});
  }
  await ready(env);
  // Only the reader's GET search vocabulary is accepted. Authenticate before
  // using a new credential-free request to the fixed public origin.
  const search=req.method==="GET"&&(path==="/api/search"||/^\/api\/search\/common\/[\w%.-]+$/.test(path));
  const auth=await authenticate(search?new Request(url.origin+"/api/search",{headers:req.headers}):req,env,true);
  if(auth instanceof Response)return auth;
  const {user}=auth;
  if(user.authorId)return writerRoute(req,env,user,source,ctx);
  if(path==="/api/authors")return authorsRoute(req,env);
  if(path==="/api/research" && req.method==="GET"){
    const [config,meta]=await Promise.all([source(env,"authoring"),source(env,"cohort")]);
    return json(await researchQueue(env.DB,{...config,meta}));
  }
  if(search){
    const target=new URL("/api/search",env.GUEST_ORIGIN);
    if(path!=="/api/search")target.pathname=path;
    for(const name of ["q","exclude","seven"]){
      const value=url.searchParams.get(name);
      if(value)target.searchParams.set(name,value);
    }
    const opts={redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(5000)};
    const result=env.LOCAL_SOURCE==="1"?await env.GUEST.fetch(target.href):await fetch(target,opts);
    if(!result.ok||!result.headers.get("content-type")?.includes("json"))throw new Problem(503,"检索暂时不可用。");
    return new Response(result.body,{headers:{"content-type":"application/json","cache-control":"private, no-store"}});
  }
  if(req.method==="GET"&&(path==="/api/home/view.js"||path==="/api/home/view.css"))
    return serve(req,env,false);
  if(path==="/api/home/view"&&req.method==="GET"){
    const location="/_tft/source/home.json";
    const response=env.LOCAL_SOURCE==="1" ? await env.ASSETS.fetch(env.ADMIN_ORIGIN+location) :
      await fetch(env.GUEST_ORIGIN+location,{redirect:"manual",cache:"no-store",signal:AbortSignal.timeout(6500)});
    if(!response.ok||!response.headers.get("content-type")?.includes("json"))throw new Problem(503,"暂时读不到主站首页，请重试。");
    return new Response(response.body,{headers:{"content-type":"application/json","cache-control":"private, no-store"}});
  }
  const inbox=/^\/api\/inbox(?:\/(collect|[a-f0-9-]{36}))?$/.exec(path);
  if(inbox){
    const config=await source(env,"authoring");
    if(req.method==="GET"){
      if(inbox[1]==="collect")return json(await discoveries(config));
      if(inbox[1])return json(await topics(env.DB,config.edition,inbox[1]));
      const {edition,build,names,market}=config;
      const [rows,sync,edited]=await Promise.all([topics(env.DB,edition,undefined,build,Date.now(),market),lastRuns(env.DB,edition,build),
        market?.variants.length||market?.comparisons.length||market?.gaps.length ? env.DB.prepare(
          "SELECT DISTINCT json_extract(b.value,'$.section') AS section FROM feed f,json_each(f.body,'$.boards') b "+
          "WHERE f.edition=? AND json_extract(b.value,'$.changed')=1").bind(edition).all() : null]);
      const brief=ownerBrief(market,build,rows,edited?.results.map(r=>r.section));
      return json({edition,build,names,rows,sync,brief});
    }
    if(!inbox[1] && req.method==="POST" && env.WRITES_DISABLED!=="1")
      return json(await saveTopic(env.DB,config,await body(req,384000)));
    throw new Problem(403,"未开放操作。");
  }
  if(path==="/api/boards"&&req.method==="GET"){
    const [custom,index,handed]=await Promise.all([createdList(env.DB),source(env,"index"),
      env.DB.prepare(`SELECT d.id, a.name, d.submitted,
        (SELECT json_group_array(json_extract(u.value,'$.unitId')) FROM json_each(d.sheet,'$.pieces') u) AS roster
        FROM author_drafts d JOIN authors a ON a.id=d.author WHERE d.edition=? AND d.submitted IS NOT NULL
        UNION ALL
        SELECT p.id, a.name, p.published, '[]' FROM author_publications p JOIN authors a ON a.id=p.author WHERE p.edition=?`)
        .bind(authoredEdition,authoredEdition).all()]);
    const writers=new Map(handed.results.map(r=>[r.id,{author:r.name,received:r.submitted,roster:JSON.parse(r.roster)}]));
    const edits=await env.DB.prepare(`SELECT e.scope,e.action,e.layout FROM edits e
      JOIN (SELECT scope,MAX(rev) AS rev FROM edits WHERE scope LIKE 's19-live/%/%/%' GROUP BY scope) h
      ON e.scope=h.scope AND e.rev=h.rev`).all();
    const latest=new Map(edits.results.map(row=>[row.scope.split("/")[2],row]));
    const names=latest.size?(await source(env,"authoring")).names:{};
    return json([...index,...custom.map(b=>({...b,...writers.get(b.id)}))].map(b=>{
      const row=latest.get(b.id);
      if(!row)return b;
      const {pieces,copy}=JSON.parse(row.layout);
      return {...b,draft:row.action==="draft",...(b.author&&{roster:pieces.map(p=>p.unitId)}),heroes:pieces.map(p=>names[p.unitId]).join(" "),
        ...(b.created&&{title:copy.p_title,name:copy.p_board})};
    }));
  }
  if(path==="/api/create"&&req.method==="POST"&&env.WRITES_DISABLED!=="1")
    return json(await createGuide(env.DB,await body(req),await source(env,"authoring")));
  if(path==="/api/home"){
    const tiers=await source(env,"tiers");
    if(req.method==="GET")return json({...await homeState(env.DB),tiers,csrf:user.csrf,guest:env.GUEST_ORIGIN,writable:env.WRITES_DISABLED!=="1"});
    if(req.method==="POST"&&env.WRITES_DISABLED!=="1"){
      const [custom,index]=await Promise.all([createdList(env.DB),source(env,"index")]);
      return json(await saveHome(env.DB,await body(req),[...index,...custom],tiers));
    }
  }
  const m=/^\/api\/(state|save|retry|check)\/([\w-]{1,110})$/.exec(path);
  if(!m)throw new Problem(404,"找不到该入口。");
  const id=m[2], db=env.DB;
  const isNew=await db.prepare("SELECT 1 AS found FROM authored WHERE id=?").bind(id).first();
  const b=isNew?await createdBoard(db,id,await source(env,"authoring")):await source(env,"board-"+id);
  if(b.id!==id||!b.scope)throw new Problem(409,"公开底稿已更新。");
  const current=await context(db,b);
  if(req.method==="GET"&&m[1]==="state"){
    const state=await manageState(db,current);
    const topic=await db.prepare("SELECT uid FROM owner_topics WHERE edition=? AND board=? AND staged>=? ORDER BY updated DESC LIMIT 1")
      .bind(b.edition,id,state.current.version).first();
    return json({...state,topic:topic?.uid,csrf:user.csrf,guest:env.GUEST_ORIGIN,writable:env.WRITES_DISABLED!=="1"});
  }
  // Authenticated read-only verification against the deployed cohort. Never publish a fixture.
  if(req.method==="POST"&&m[1]==="check"){
    const {current:record}=await manageState(db,current);
    if(record.conflict)throw new Problem(409,"请先处理底稿冲突。");
    const query=queryFor(b,record.layout,await source(env,"cohort"));
    return json(await collect(query));
  }
  if(req.method==="POST"&&env.WRITES_DISABLED!=="1"){
    if(m[1]==="save"){
      const input=await body(req);
      const result=await manageSave(db,current,input,input.action==="draft"?null:await source(env,"cohort"));
      if(result.queued)ctx.waitUntil(drain(db,id));
      return json(result);
    }
    if(m[1]==="retry"){ctx.waitUntil(drain(db,id));return json({ok:true});}
  }
  throw new Problem(403,"未开放操作。");
}

export default {
  async fetch(req,env,ctx) {
    try{return await route(req,env,ctx)}
    catch(e){return e instanceof Problem?json({error:e.message},e.status):json({error:"本次操作未核实，请保留修改后重试。"},503)}
  },
  async scheduled(_event,env){
    if(env.WRITES_DISABLED==="1")return;
    await ready(env);
    const results=await Promise.allSettled([drain(env.DB),
      env.TOPIC_SYNC_DISABLED!=="1"&&refreshTopics(env.DB,file=>source(env,file))]);
    if(results[0].status==="rejected")throw Error("发布战绩重采未完成");
    if(results[1].status==="rejected")throw Error("选题同步未完成，下轮续查");
  }
};
