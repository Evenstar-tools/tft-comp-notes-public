// Author drafts remain private. The only transfer is a frozen copy into the
// owner's unpublished seeds, never an edit, a collection job or a feed entry.
import { Problem } from "../pilot/storage.mjs";
import { checkedSheet, sameSheet } from "../domain/pilot-content.ts";
import { boardFromSeed, checkCreated, createdInfo, createdScope, edition, isGuideId, prepareSeed } from "./authored.mjs";

const active="EXISTS(SELECT 1 FROM authors WHERE id=? AND revoked IS NULL)";
const denied=()=>new Problem(403,"作者权限已停用。");
const conflict=()=>new Problem(409,"稿件已变更或已交稿，请重新打开核对。");
const occupied=()=>new Problem(409,"棋盘编号或攻略地址已占用，请换一个新稿件。");
const scope=(author,id)=>[edition,"author",id,author].join("/");
const baseline=(key,config)=>JSON.stringify([key,config.build]);

function identity(user,config){
  if(typeof user?.authorId!=="string"||!user.authorId)throw denied();
  if(config.edition!==edition)throw new Problem(409,"赛季已更新，请重新打开。");
  return user.authorId;
}
function info(row){
  const submitted=row.submitted!=null;
  return {...createdInfo(row,false),draft:!submitted,submitted};
}
async function requireActive(db,author){
  if(!await db.prepare("SELECT 1 FROM authors WHERE id=? AND revoked IS NULL").bind(author).first())throw denied();
}
async function own(db,author,id){
  if(!isGuideId(id))throw new Problem(400,"稿件编号无效。");
  const row=await db.prepare("SELECT * FROM author_drafts WHERE author=? AND edition=? AND id=? AND "+active)
    .bind(author,edition,id,author).first();
  if(!row)await requireActive(db,author);
  return row;
}

export async function authorDraftList(db,user,config){
  const author=identity(user,config);
  const rows=await db.prepare("SELECT id,section,title,name,heroes,submitted FROM author_drafts "+
    "WHERE author=? AND edition=? AND "+active+" ORDER BY updated DESC,id").bind(author,edition,author).all();
  if(!rows.results.length)await requireActive(db,author);
  return rows.results.map(info);
}

export async function authorDraftState(db,user,id,config){
  const author=identity(user,config), row=await own(db,author,id);
  if(!row)throw new Problem(404,"未找到这篇稿件。");
  const board=boardFromSeed({...row,sheet:row.seed},config);
  board.scope=scope(author,id);
  board.baseline=baseline(board.scope,config);
  return {board,baseLayout:board.sheet,revision:row.rev,submitted:row.submitted!=null,versions:[],sample:null,
    current:{version:0,layout:board.sheet,conflict:false},
    draft:{version:row.rev,created:row.updated,layout:JSON.parse(row.sheet),conflict:false}};
}

// Check both the build's static boards and the live DB in the guarded write.
// Different authors may work on the same id privately, but only one can hand it off.
const available="NOT EXISTS(SELECT 1 FROM authored WHERE id=? OR section=?) "+
  "AND NOT EXISTS(SELECT 1 FROM edits WHERE scope=?) "+
  "AND NOT EXISTS(SELECT 1 FROM feed WHERE edition=? AND (json_type(body,?) IS NOT NULL OR json_type(body,?) IS NOT NULL))";
function reservation(config,{id,section}){
  if(!Array.isArray(config.index))throw new Problem(503,"暂时读不到棋盘目录。");
  if(config.index.some(b=>b.id.toLowerCase()===id||b.section===section))throw occupied();
  return [id,section,createdScope(section,id),edition,'$.boards."'+id+'"','$.stories."'+section+'"'];
}
export async function createAuthorDraft(db,user,input,config){
  const author=identity(user,config);
  if(Object.hasOwn(input??{},"topic"))throw new Problem(400,"作者稿件不能关联站主选题。");
  const s=prepareSeed(input,config), sheet=JSON.stringify(s.sheet), now=Date.now();
  const result=await db.prepare("INSERT OR IGNORE INTO author_drafts "+
    "(author,edition,id,section,title,name,heroes,category,seed,sheet,created,updated) "+
    "SELECT ?,?,?,?,?,?,?,?,?,?,?,? WHERE "+active+" AND "+available)
    .bind(author,edition,s.id,s.section,s.title,s.name,s.heroes,s.category,sheet,sheet,now,now,
      author,...reservation(config,s)).run();
  if(result.meta.changes)return info(s);
  const old=await own(db,author,s.id);
  if(!old)throw occupied();
  // Retry against the original seed, not a newer saved or submitted revision.
  const content=value=>JSON.stringify(value,(k,v)=>k==="instanceId"?undefined:v);
  if(old.category!==s.category||content(JSON.parse(old.seed))!==content(s.sheet))throw conflict();
  return info(old);
}

const saveKeys=["action","operation","revision","scope","baseline","layout"];
export async function saveAuthorDraft(db,user,id,input,config){
  const author=identity(user,config), key=scope(author,id);
  const {action,operation,revision}=input??{};
  if(!isGuideId(id)||!isGuideId(operation)||!Number.isSafeInteger(revision)||revision<0||
    !["draft","submit"].includes(action)||input.scope!==key||Object.keys(input).some(k=>!saveKeys.includes(k)))
    throw new Problem(400,"请只保存或提交自己正在编辑的稿件。");
  const row=await own(db,author,id);
  if(!row)throw new Problem(404,"未找到这篇稿件。");
  const submit=action==="submit", version=revision+1;
  let layout;
  try{layout=checkedSheet(input.layout,JSON.parse(row.seed),config.catalog)}
  catch(e){throw new Problem(400,e instanceof TypeError?"编辑内容无效。":e.message)}
  checkCreated(layout,submit,"交稿");
  function repeated(old){
    return old?.operation===operation&&old.rev===version&&(old.submitted!=null)===submit&&sameSheet(JSON.parse(old.sheet),layout);
  }
  if(repeated(row))return {version,submitted:submit,repeated:true};
  if(row.submitted!=null||row.rev!==revision||row.operation===operation||input.baseline!==baseline(key,config))throw conflict();
  if(!submit&&sameSheet(JSON.parse(row.sheet),layout))return {version:revision,submitted:false,unchanged:true};
  const now=Date.now(), heroes=layout.pieces.map(p=>config.names[p.unitId]).join(" ");
  const update=db.prepare("UPDATE author_drafts SET title=?,name=?,heroes=?,sheet=?,rev=rev+1,operation=?,updated=?,submitted=? "+
    "WHERE author=? AND edition=? AND id=? AND rev=? AND submitted IS NULL AND "+active+(submit?" AND "+available:""))
    .bind(layout.copy.p_title,layout.copy.p_board,heroes,JSON.stringify(layout),operation,now,submit?now:null,
      author,edition,id,revision,author,...(submit?reservation(config,row):[]));
  const statements=[update];
  // D1 batch is transactional. Only the winning revision can insert its own
  // locked snapshot. Any failure to insert rolls the lock back with the update.
  if(submit)statements.push(db.prepare("INSERT INTO authored(id,edition,section,title,name,heroes,category,sheet,created) "+
    "SELECT id,edition,section,title,name,heroes,category,sheet,submitted FROM author_drafts "+
    "WHERE changes()=1 AND author=? AND edition=? AND id=? AND rev=? AND operation=? AND submitted IS NOT NULL")
    .bind(author,edition,id,version,operation));
  const [result]=await db.batch(statements);
  if(result.meta.changes)return {version,submitted:submit};
  const latest=await own(db,author,id);
  if(repeated(latest))return {version,submitted:submit,repeated:true};
  if(submit&&latest?.rev===revision&&latest.submitted==null)throw occupied();
  throw conflict();
}
