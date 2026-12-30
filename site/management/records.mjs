import { Problem } from "../pilot/storage.mjs";
import { checkedSheet, mergeSheet, needsSample, sameSheet } from "../domain/pilot-content.ts";
import { checkCreated } from "./authored.mjs";
import { planCreatedSample, createdSampleStatements } from "./created-sample.mjs";
import { queryFor } from "./sample.mjs";
import { transfer } from "./inbox.mjs";
import { addToSheet } from "../domain/owner-topics.ts";

const conflict=()=>new Problem(409,"其他窗口或部署已更新，请比对两版后再保存。");
const key=(bucket,id)=>"$."+bucket+'."'+id+'"';
const empty='{"boards":{},"stories":{}}';
export async function feed(db,edition){
  return (await db.prepare("SELECT body FROM feed WHERE edition=?").bind(edition).first())?.body??empty;
}

export async function context(db,b) {
  const path=key("stories",b.section);
  const row=await db.prepare("SELECT json_extract(body,?) AS story,json_extract(body,?) AS active FROM feed WHERE edition=?")
    .bind(path,key("boards",b.id),b.edition).first();
  const story=JSON.parse(row?.story??"null")??{rev:0,changes:{}};
  const active=JSON.parse(row?.active??"null");
  const copy={...(active?.created?.copy??b.sheet.copy)};
  let clash=false;
  for(const [k,[before,after]] of Object.entries(story.changes)){
    if(copy[k]===before||copy[k]===after) copy[k]=after;
    else clash=true;
  }
  const sheet={...b.sheet,copy};
  const baseline=JSON.stringify([b.scope,b.build,b.team.revision,b.sheet,story.rev]);
  return {board:{...b,sheet,baseline,...(b.created&&active&&{title:active.title,team:{...b.team,name:active.name},unpublished:false})},original:b.sheet,story,path,clash,active};
}

function view(row,ctx,historical=false){
  const source=JSON.parse(row.source), layout=JSON.parse(row.layout);
  const {board}=ctx;
  // The prose belongs to the whole guide. A different board may have published it more recently.
  if(row.action!=="draft"&&!historical) source.copy=layout.copy=board.sheet.copy;
  const target=historical?ctx.original:board.sheet;
  const merged=mergeSheet(source,layout,target,board.catalog);
  return {version:row.rev,created:row.created,layout:merged??layout,conflict:!merged||ctx.clash};
}

export async function manageState(db,ctx){
  const {board,active}=ctx;
  const [head,history,job]=await db.batch([
    db.prepare("SELECT * FROM edits WHERE scope=? ORDER BY rev DESC LIMIT 1").bind(board.scope),
    db.prepare("SELECT * FROM edits WHERE scope=? AND action<>'draft' ORDER BY rev DESC LIMIT 40").bind(board.scope),
    db.prepare("SELECT attempt,due,failed FROM collection WHERE id=?").bind(board.id)
  ]);
  const last=head.results[0], versions=history.results;
  return {board,baseLayout:ctx.original,revision:last?.rev??0,versions:versions.map(row=>view(row,ctx,true)),
    current:versions.length?view(versions[0],ctx):{version:0,layout:board.sheet,conflict:ctx.clash},
    draft:last?.action==="draft"?view(last,ctx):board.created&&!last?{version:0,layout:board.sheet}:null,
    job:job.results[0],sample:active?.sample?.build===board.build?active.sample:null};
}

// A writer publication supplies a server-built ownership guard and private
// bookkeeping statements. They run in the same batch as the public revision.
export async function manageSave(db,ctx,input,meta,writer) {
  const {board:b,story,path,original,active}=ctx;
  const {scope,operation,revision,action,target}=input;
  const restoring=action==="restore", draft=action==="draft";
  if(writer&&(!b.created||action!=="publish"||input.topic))throw new Problem(403,"只能发布自己的新建攻略。");
  if(input.topic&&!draft)throw new Problem(400,"选题只能先存为草稿。");
  if(scope!==b.scope||!Number.isSafeInteger(revision)||revision<0||typeof operation!=="string"||
    !/^[a-f0-9-]{36}$/.test(operation)||!["publish","resolve","draft","restore"].includes(action)||
    (restoring&&(!Number.isSafeInteger(target)||target<0))) throw new Problem(400,"保存参数不正确。");
  const rev=revision+1;
  const existing=async()=>db.prepare(`SELECT e.rev,e.action,e.target,e.layout,t.uid,t.public_path,t.from_revision
    FROM edits e LEFT JOIN owner_topics t ON t.edition=? AND t.board=? AND t.staged=e.rev
    WHERE e.scope=? AND e.operation=?`).bind(b.edition,b.id,scope,operation).first();
  let layout;
  try{if(!restoring) layout=checkedSheet(input.layout,b.sheet,b.catalog);}
  catch(e){throw new Problem(400,e instanceof TypeError?"编辑内容无效。":e.message)}
  function repeat(old) {
    if(!old||old.rev!==rev||old.action!==action||old.target!==(target??null)||
      (old.uid??undefined)!==input.topic?.uid||
      (old.from_revision??undefined)!==input.topic?.revision||
      (old.uid && (input.topic.field==="notes"?!old.public_path.endsWith(".layout.notes"):
        !old.public_path.endsWith('."'+input.topic.field+'"'+(b.created?"":"[1]"))))||
      (!restoring&&old.layout!==JSON.stringify(layout))) throw conflict();
    return {version:rev,repeated:true};
  }
  const old=await existing();
  if(old)return repeat(old);
  if(input.baseline!==b.baseline || ctx.clash&&action!=="resolve") throw conflict();
  const s=await manageState(db,ctx);
  if(s.revision!==revision||s.current.conflict&&action!=="resolve")throw conflict();
  const topic=input.topic?await transfer(db,b,input.topic,"补充变阵"):null;
  if(topic){
    if(s.draft?.conflict||s.current.conflict)throw conflict();
    let expected;
    try{expected=addToSheet((s.draft??s.current).layout,topic.field,topic.doc)}
    catch(e){throw new Problem(400,e.message)}
    if(!sameSheet(layout,expected))throw conflict();
  }
  if(restoring){
    if(!target&&b.created)throw new Problem(400,"新建攻略只能恢复已发布的版本。");
    if(!target) layout=original;
    else{
      const row=s.versions.find(v=>v.version===target);
      if(!row||row.conflict)throw conflict();
      layout=row.layout;
    }
  }
  if(b.created)checkCreated(layout,!draft);
  if(draft && sameSheet(s.draft?.layout??s.current.layout,layout) ||
      !draft && !s.draft && !s.current.conflict && sameSheet(s.current.layout,layout))
    return {version:revision,unchanged:true};
  const changes={};
  if(!b.created)for(const [k,v] of Object.entries(original.copy))if(layout.copy[k]!==v)changes[k]=[v,layout.copy[k]];
  const changed=!!b.created||needsSample(original,layout,b.catalog);
  let query,plan;
  try{
    if(b.created)plan=planCreatedSample({action,board:b,layout,meta,active});
    else if(!draft&&changed)query=queryFor(b,layout,meta);
  }
  catch(e){throw new Problem(400,e.message+"，可以先保存草稿。")}
  const sample=query&&active?.signature===query.signature?active.sample:null;
  const body={version:rev,section:b.section,primary:b.primary,title:b.title,name:b.name,scope,build:b.build,base:{...(b.created?layout:original),copy:{}},layout:{...layout,copy:{}},
    changed,signature:query?.signature,sample:sample??null};
  if(plan){
    const now=new Date().toISOString();
    Object.assign(body,{title:layout.copy.p_title,name:layout.copy.p_board,signature:plan.signature,sample:plan.sample,
      created:{category:b.team.category,recordedAt:active?.created?.recordedAt??now,updatedAt:now,copy:layout.copy}});
  }
  const guard="EXISTS(SELECT 1 FROM edits WHERE scope=? AND rev=? AND operation=?)";
  const gate=writer??topic;
  const stmt=[db.prepare(`INSERT INTO edits(scope,rev,operation,action,source,layout,target,created)
    SELECT ?,?,?,?,?,?,?,? WHERE COALESCE((SELECT MAX(rev) FROM edits WHERE scope=?),0)=?
    AND COALESCE((SELECT json_extract(body,?) FROM feed WHERE edition=?),0)=?`+(gate?.guard??""))
    .bind(scope,rev,operation,action,JSON.stringify(draft?b.sheet:original),JSON.stringify(layout),target??null,Date.now(),
      scope,revision,path+".rev",b.edition,story.rev,...gate?.params??[])];
  if(writer)stmt.push(...writer.statements);
  if(topic)stmt.push(topic.bind(b,rev,"changes()=1 AND "+guard,[scope,rev,operation]));
  if(!draft){
    const args=[scope,rev,operation];
    // A pending collection may have finished since context() read this board.
    // Reuse the current database value only when the guarded revision has the same roster and cohort.
    const keepSample=plan&&!plan.queued;
    const samplePath=key("boards",b.id)+".sample";
    stmt.push(db.prepare(`INSERT INTO feed(edition,body)
      SELECT ?,json_set(COALESCE((SELECT body FROM feed WHERE edition=?),?),?,json(?),?,json(?))
      WHERE `+guard+" AND COALESCE((SELECT json_extract(body,?) FROM feed WHERE edition=?),0)=? ON CONFLICT(edition) DO UPDATE SET body="+
        (keepSample?"json_set(excluded.body,?,json_extract(feed.body,?))":"excluded.body"))
      .bind(b.edition,b.edition,empty,key("boards",b.id),JSON.stringify(body),path,JSON.stringify({rev:story.rev+1,changes}),
        ...args,path+".rev",b.edition,story.rev,...(keepSample?[samplePath,samplePath]:[])));
    if(plan)stmt.push(...createdSampleStatements(db,{id:b.id,edition:b.edition,version:rev},plan));
    else stmt.push(db.prepare("DELETE FROM collection WHERE id=? AND rev<? AND "+guard).bind(b.id,rev,...args));
    if(query&&!sample)stmt.push(db.prepare(`INSERT OR IGNORE INTO collection(id,edition,rev,query,due)
      SELECT ?,?,?,?,? WHERE `+guard+" AND (SELECT json_extract(body,?) FROM feed WHERE edition=?)=?")
      .bind(b.id,b.edition,rev,JSON.stringify(query),Date.now(),...args,key("boards",b.id)+".version",b.edition,rev));
  }
  const result=await db.batch(stmt);
  if(!result[0].meta.changes)return repeat(await existing());
  return {version:rev,queued:plan?.queued??!!(query&&!sample)};
}
