// Shared revisions hold only publications and the owner's edits. An author's
// own revision and unpublished changes live in author_drafts throughout.
import { Problem } from "../pilot/storage.mjs";
import { checkedSheet, sameSheet } from "../domain/pilot-content.ts";
import { boardFromSeed, checkCreated, createdBoard, createdInfo, createdScope, edition, isGuideId, prepareSeed } from "./authored.mjs";
import { context, manageSave } from "./records.mjs";

const active="EXISTS(SELECT 1 FROM authors WHERE id=? AND revoked IS NULL)";
const denied=()=>new Problem(403,"作者权限已停用。");
const conflict=()=>new Problem(409,"稿件或公开版已更新，请重新打开核对。");
const occupied=()=>new Problem(409,"棋盘编号或攻略地址已占用，请换一个新稿件。");
const blocked=()=>new Problem(409,"其他修改尚未处理，暂时只能保存自己的草稿。");
const boardPath=id=>'$.boards."'+id+'"';
const owns="author=? AND edition=? AND id=? AND rev=? AND submitted IS NULL";
const privateScope=row=>[edition,"author",row.id,row.author].join("/");
const scope=row=>row.live?createdScope(row.section,row.id):privateScope(row);
const baseline=(row,config)=>JSON.stringify([scope(row),config.build,row.live?.version??0,row.base??0]);
const ownerDraft=async(db,key)=>(await db.prepare("SELECT action FROM edits WHERE scope=? ORDER BY rev DESC LIMIT 1")
  .bind(key).first())?.action==="draft";

function identity(user,config){
  if(typeof user?.authorId!=="string"||!user.authorId)throw denied();
  if(config.edition!==edition)throw new Problem(409,"赛季已更新，请重新打开。");
  return user.authorId;
}
// Authentication precedes the write. A concurrent rotation also invalidates
// the request's session, even though the same author id will remain active.
function writeAccess(user){
  if(!user.csrf)return {guard:active,params:[user.authorId]};
  return {guard:active+" AND EXISTS(SELECT 1 FROM author_sessions WHERE author=? AND csrf=? AND expires>?)",
    params:[user.authorId,user.authorId,user.csrf,Date.now()]};
}
function labels(layout,config){
  return {title:layout.copy.p_title,name:layout.copy.p_board,heroes:layout.pieces.map(p=>config.names[p.unitId]).join(" ")};
}
function publicSheet(live){
  return {...live.layout,copy:live.created.copy};
}
function info(row,config){
  const submitted=row.submitted!=null, draft=!submitted&&(!row.live||!!row.draft);
  // With no private edit, list the current public title even after an owner publication.
  const source=row.live&&!draft?{...row,...labels(publicSheet(row.live),config)}:row;
  return {...createdInfo(source,!!row.live),draft,submitted};
}
async function requireActive(db,author){
  if(!await db.prepare("SELECT 1 FROM authors WHERE id=? AND revoked IS NULL").bind(author).first())throw denied();
}

// Join by all three keys. An unrelated author's private copy may have the same
// UUID. Never infer ownership from authored, a matching title or the public feed.
const linked="p.published,p.base,p.draft,json_extract(f.body,'$.boards.\"'||p.id||'\"') AS live "+
  "FROM author_drafts d LEFT JOIN author_publications p "+
  "ON p.edition=d.edition AND p.id=d.id AND p.author=d.author "+
  "LEFT JOIN feed f ON f.edition=p.edition WHERE d.author=? AND d.edition=? AND "+active;
function read(row){
  if(row.published==null)return row;
  const live=JSON.parse(row.live);
  if(!live?.created||live.scope!==createdScope(row.section,row.id)||live.section!==row.section||
    !Number.isSafeInteger(live.version)||live.version<row.base)throw conflict();
  return {...row,live};
}
async function own(db,author,id){
  if(!isGuideId(id))throw new Problem(400,"稿件编号无效。");
  const row=await db.prepare("SELECT d.*,"+linked+" AND d.id=?").bind(author,edition,author,id).first();
  if(!row){await requireActive(db,author);return}
  return read(row);
}

export async function authorDraftList(db,user,config){
  const author=identity(user,config);
  const rows=await db.prepare("SELECT d.id,d.section,d.title,d.name,d.heroes,d.submitted,"+
    "(SELECT json_group_array(json_extract(u.value,'$.unitId')) FROM json_each(d.sheet,'$.pieces') u) AS units,"+
    linked+" ORDER BY d.updated DESC,d.id")
    .bind(author,edition,author).all();
  if(!rows.results.length)await requireActive(db,author);
  return rows.results.map(raw=>{
    const row=read(raw), card=info(row,config);
    const roster=row.live&&!card.draft?row.live.layout.pieces.map(p=>p.unitId):JSON.parse(row.units);
    return {...card,roster};
  });
}

export async function authorDraftState(db,user,id,config){
  const author=identity(user,config), row=await own(db,author,id);
  if(!row)throw new Problem(404,"未找到这篇稿件。");
  const {live}=row, current=live?publicSheet(live):JSON.parse(row.seed);
  const board=boardFromSeed({...row,...(live&&!row.draft?labels(current,config):{}),sheet:JSON.stringify(current)},config);
  board.scope=scope(row);
  board.baseline=baseline(row,config);
  board.unpublished=!live;
  const [head,job]=live?await db.batch([
    db.prepare("SELECT action FROM edits WHERE scope=? ORDER BY rev DESC LIMIT 1").bind(board.scope),
    db.prepare("SELECT attempt,due,failed FROM collection WHERE edition=? AND id=?").bind(edition,id)
  ]):[];
  return {board,baseLayout:current,revision:row.rev,submitted:row.submitted!=null,versions:[],
    publishBlocked:head?.results[0]?.action==="draft",job:job?.results[0],sample:live?.sample&&live.sample.build===config.build?live.sample:null,
    current:{version:live?.version??0,layout:current,conflict:false},
    draft:live&&!row.draft?null:{version:row.rev,created:row.updated,layout:JSON.parse(row.sheet),conflict:!!live&&live.version!==row.base}};
}

// Reserve a fresh id only at first publication, checking both static and
// live boards. Legacy handoffs stay frozen and never acquire ownership here.
const available="NOT EXISTS(SELECT 1 FROM authored WHERE id=? OR section=?) "+
  "AND NOT EXISTS(SELECT 1 FROM edits WHERE scope=?) "+
  "AND NOT EXISTS(SELECT 1 FROM feed WHERE edition=? AND (json_type(body,?) IS NOT NULL OR json_type(body,?) IS NOT NULL)) "+
  "AND NOT EXISTS(SELECT 1 FROM author_publications WHERE edition=? AND id=?)";
function reservation(config,{id,section}){
  if(!Array.isArray(config.index))throw new Problem(503,"暂时读不到棋盘目录。");
  if(config.index.some(b=>b.id.toLowerCase()===id||b.section===section))throw occupied();
  return [id,section,createdScope(section,id),edition,boardPath(id),'$.stories."'+section+'"',edition,id];
}
export async function createAuthorDraft(db,user,input,config){
  const author=identity(user,config);
  if(Object.hasOwn(input??{},"topic"))throw new Problem(400,"作者稿件不能关联站主选题。");
  const s=prepareSeed(input,config), sheet=JSON.stringify(s.sheet), now=Date.now(), access=writeAccess(user);
  const result=await db.prepare("INSERT OR IGNORE INTO author_drafts "+
    "(author,edition,id,section,title,name,heroes,category,seed,sheet,created,updated) "+
    "SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE "+access.guard+" AND "+available)
    .bind(author,edition,s.id,s.section,s.title,s.name,s.heroes,s.category,sheet,sheet,now,now,
      ...access.params,...reservation(config,s)).run();
  if(result.meta.changes)return info(s,config);
  const old=await own(db,author,s.id);
  if(!old)throw occupied();
  const content=value=>JSON.stringify(value,(k,v)=>k==="instanceId"?undefined:v);
  if(old.category!==s.category||content(JSON.parse(old.seed))!==content(s.sheet))throw conflict();
  return info(old,config);
}

const saveKeys=["action","operation","revision","scope","baseline","layout"];
export async function saveAuthorDraft(db,user,id,input,config){
  const author=identity(user,config), {action,operation,revision}=input??{};
  if(!isGuideId(id)||!isGuideId(operation)||!Number.isSafeInteger(revision)||revision<0||
    !["draft","publish"].includes(action)||Object.keys(input).some(k=>!saveKeys.includes(k)))
    throw new Problem(400,"请只保存或发布自己的稿件。");
  const row=await own(db,author,id);
  if(!row)throw new Problem(404,"未找到这篇稿件。");
  if(row.submitted!=null)throw new Problem(409,"这篇稿件已交给站主，只能查看交稿快照。");
  const publish=action==="publish", version=revision+1, token=publish?"publish:"+operation:operation;
  let layout;
  try{layout=checkedSheet(input.layout,JSON.parse(row.seed),config.catalog)}
  catch(e){throw new Problem(400,e instanceof TypeError?"编辑内容无效。":e.message)}
  checkCreated(layout,publish);
  function repeated(old){
    return old?.operation===token&&old.rev===version&&(input.scope===scope(old)||publish&&input.scope===privateScope(old))
      &&sameSheet(JSON.parse(old.sheet),layout);
  }
  if(repeated(row))return {version,repeated:true};
  if(input.scope!==scope(row))throw new Problem(400,"稿件不匹配。");
  if(row.rev!==revision||row.operation===operation||row.operation==="publish:"+operation||
    input.baseline!==baseline(row,config))throw conflict();

  const live=row.live, current=live&&publicSheet(live);
  const stale=live&&row.draft&&row.base!==live.version;
  if(publish&&stale)throw new Problem(409,"公开版已更新，请先对照并保存自己的草稿。");
  const unchanged=live&&sameSheet(current,layout);
  if(publish&&unchanged&&await ownerDraft(db,live.scope))throw blocked();
  const thisDraft=!live||row.draft;
  if(!stale&&(!publish||unchanged)&&sameSheet(thisDraft?JSON.parse(row.sheet):current,layout))
    return {version:revision,unchanged:true};

  const now=Date.now(), metadata=labels(layout,config), {title,name,heroes}=metadata;
  const sheet=JSON.stringify(layout), identityArgs=[author,edition,id,revision];
  const update=(guard,params=[])=>db.prepare("UPDATE author_drafts SET title=?,name=?,heroes=?,sheet=?,rev=rev+1,operation=?,updated=? "+
    "WHERE "+owns+" AND "+guard).bind(title,name,heroes,sheet,token,now,...identityArgs,...params);
  const mapped="EXISTS(SELECT 1 FROM author_publications WHERE author=? AND edition=? AND id=?)";
  const ownerKey=[author,edition,id], access=writeAccess(user);
  try{
    if(!publish||unchanged){
      // Saving a private draft never creates a shared edit. Explicitly saving
      // after a conflict confirms the new public baseline, even for unchanged prose.
      const guard=access.guard+(live?" AND "+mapped+" AND EXISTS(SELECT 1 FROM feed WHERE edition=? AND json_extract(body,?)=?)":"");
      const statements=[update(guard,[...access.params,...(live?[...ownerKey,edition,boardPath(id)+".version",live.version]:[])])];
      if(live)statements.push(db.prepare("UPDATE author_publications SET base=?,draft=? "+
        "WHERE changes()=1 AND author=? AND edition=? AND id=?").bind(live.version,unchanged?0:1,...ownerKey));
      const [result]=await db.batch(statements);
      if(result.meta.changes)return {version};
    }else{
      // Only the confirmed layout may seed the owner's record. A private seed,
      // intermediate draft and author identity never enter edits or the public feed.
      const fresh=reservation(config,row);
      const b=live?await createdBoard(db,id,config):boardFromSeed({...row,...metadata,created:now,sheet},config);
      const ctx=await context(db,b);
      if(!live&&(ctx.active||ctx.story.rev))throw occupied();
      if(live&&(ctx.active?.version!==live.version||b.scope!==live.scope))throw conflict();
      const publicRevision=live?.version??0;
      const writer={
        guard:" AND "+access.guard+" AND EXISTS(SELECT 1 FROM author_drafts WHERE "+owns+") AND "+(live?mapped:available),
        params:[...access.params,...identityArgs,...(live?ownerKey:fresh)],
        statements:[update("changes()=1")]
      };
      if(!live)writer.statements.push(
        db.prepare("INSERT INTO authored(id,edition,section,title,name,heroes,category,sheet,created) "+
          "SELECT ?,?,?,?,?,?,?,?,? WHERE changes()=1").bind(id,edition,row.section,title,name,heroes,row.category,sheet,now),
        db.prepare("INSERT INTO author_publications(author,edition,id,base,draft,published) SELECT ?,?,?,1,0,? WHERE changes()=1")
          .bind(...ownerKey,now));
      else writer.statements.push(db.prepare("UPDATE author_publications SET base=?,draft=0,published=? "+
        "WHERE changes()=1 AND author=? AND edition=? AND id=?").bind(publicRevision+1,now,...ownerKey));
      const result=await manageSave(db,ctx,{action,operation,scope:b.scope,baseline:ctx.board.baseline,
        revision:publicRevision,layout},config.meta,writer);
      if(!result.repeated)return {version,queued:result.queued};
    }
  }catch(error){
    if(error.status!==409)throw error;
    const latest=await own(db,author,id);
    if(repeated(latest))return {version,repeated:true};
    if(live&&await ownerDraft(db,live.scope))throw blocked();
    throw error;
  }
  if(repeated(await own(db,author,id)))return {version,repeated:true};
  throw conflict();
}
