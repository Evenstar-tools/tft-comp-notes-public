// Only the signed-in manager can read these seeds. Published content goes into the
// same versioned release as an existing board. Never expose an unpublished seed.
import { Problem } from "../pilot/storage.mjs";
import { checkedSheet } from "../domain/pilot-content.ts";
import { checkedGuideDraft, guideDraftEdition, guideDraftSheet } from "../domain/guide-draft.ts";
import { usedPopulation } from "../domain/team.ts";
import { boardLayout } from "../domain/published-board-layout.ts";
import { transfer } from "./inbox.mjs";

export const edition=guideDraftEdition;
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const isGuideId=id=>typeof id==="string"&&uuid.test(id);
const labels={p_title:"攻略标题",p_board:"棋盘名称",p_open:"开局与转阵",p_play:"运营与搜牌",p_alt:"装备与变阵"};
const fields=Object.fromEntries(Object.entries(labels).map(([key,label])=>[key,[key.slice(2),label]]));
const clean=(v,n)=>typeof v==="string" && v.trim().length>0 && v.length<=n && !/[\x00-\x1f<>]|https?:\/\//i.test(v);
const info=({id,section,title,name,heroes},published)=>({id,section,title,name,heroes,primary:true,created:true,
  unpublished:!published,href:"/guides/"+section+"?team="+id});
export { info as createdInfo };

export async function createdList(db){
  const rows=await db.prepare(`SELECT s.id, s.section, s.title, s.name, s.heroes,
    json_extract(f.body,'$.boards."'||s.id||'".title') AS liveTitle,
    json_extract(f.body,'$.boards."'||s.id||'".name') AS liveName
    FROM authored s LEFT JOIN feed f ON f.edition=s.edition WHERE s.edition=? ORDER BY s.created DESC`).bind(edition).all();
  return rows.results.map(r=>info({...r,title:r.liveTitle??r.title,name:r.liveName??r.name},!!r.liveTitle));
}

function manualSheet(input,config){
  const {title,name,category,units}=input;
  if(!clean(title,42)||!clean(name,24)||!config.categories.includes(category))
    throw new Problem(400,"请填写攻略标题、棋盘名称并选择分类。");
  if(!Array.isArray(units)||!units.length||units.length>10||new Set(units).size!==units.length||
      units.some(u=>!config.catalog.units.includes(u)))throw new Problem(400,"请选择 1～10 名不重复的上阵英雄。");
  const pieces=units.map((unitId,i)=>({unitId,instanceId:crypto.randomUUID(),position:[1,3,5,9,11,21,27,23,25,16][i],stars:2,items:[]}));
  if(usedPopulation(pieces)>10)throw new Problem(400,"上阵人口不能超过 10。");
  const raw={pieces,notes:"",conditions:[],copy:{p_title:title.trim(),p_board:name.trim(),p_open:"",p_play:"",p_alt:""}};
  try{return checkedSheet(raw,raw,config.catalog)}catch(e){throw new Problem(400,e.message)}
}

export function prepareSeed(input,config){
  if(!isGuideId(input?.id))throw new Problem(400,"草稿编号无效，请重新打开。");
  const {id}=input, importing=Object.hasOwn(input,"draft");
  const allowed=importing?["id","draft"]:["id","title","name","category","units","topic"];
  if(Object.keys(input).some(k=>!allowed.includes(k)) || (importing&&Object.hasOwn(input.draft??{},"review")))
    throw new Problem(400,"仅接受新攻略内容，不能附带私有数据或其他操作。");
  let sheet,category;
  if(importing){
    try{
      const draft=checkedGuideDraft(input.draft,config.catalog,config.categories);
      sheet=guideDraftSheet(draft);
      category=draft.category;
    }catch(e){throw new Problem(400,e.message)}
  }else{
    sheet=manualSheet(input,config);
    category=input.category;
  }
  const units=sheet.pieces.map(p=>p.unitId);
  const short=config.aliases[units[0]]||"team";
  const section="notes-"+short+"-"+id.slice(0,8);
  return {id,section,title:sheet.copy.p_title,name:sheet.copy.p_board,heroes:units.map(u=>config.names[u]).join(" "),category,sheet};
}

export async function createGuide(db,input,config){
  if(config.edition!==edition)throw new Problem(409,"赛季已更新，请重新打开管理站。");
  const s=prepareSeed(input,config);
  async function repeated(){
    const old=await db.prepare(`SELECT a.*,t.uid,t.from_revision FROM authored a LEFT JOIN owner_topics t
      ON t.edition=a.edition AND t.board=a.id AND t.staged=0 WHERE a.id=? AND a.edition=?`).bind(s.id,edition).first();
    if(!old)return;
    // Retries get fresh instance IDs. A topic's note comes from the linked revision, never the caller.
    const content=({pieces,copy,notes})=>JSON.stringify([pieces.map(p=>[p.unitId,p.position,p.stars,p.items]),copy,old.uid?null:notes]);
    if((old.uid??undefined)!==input.topic?.uid||(old.from_revision??undefined)!==input.topic?.revision||
      (old.uid&&input.topic.field!=="notes")||old.title!==s.title||old.name!==s.name||old.category!==s.category||
      content(JSON.parse(old.sheet))!==content(s.sheet))
      throw new Problem(409,"已存在其他草稿，请重新打开切换阵容。");
    return info(old,false);
  }
  if(input.topic){
    const prior=await repeated();
    if(prior)return prior;
  }
  const topic=input.topic?await transfer(db,config,input.topic,"试写新阵"):null;
  if(topic){
    if(topic.field!=="notes")throw new Problem(400,"新攻略从本盘说明开始。");
    try{s.sheet=checkedSheet({...s.sheet,notes:topic.text},s.sheet,config.catalog)}
    catch(e){throw new Problem(400,e.message)}
  }
  const sheet=JSON.stringify(s.sheet);
  const create=db.prepare(`INSERT OR IGNORE INTO authored (id,edition,section,title,name,heroes,category,sheet,created)
    SELECT ?,?,?,?,?,?,?,?,? WHERE 1`+(topic?.guard??""))
    .bind(s.id,edition,s.section,s.title,s.name,s.heroes,s.category,sheet,Date.now(),...topic?.params??[]);
  const [result]=await db.batch([create,...topic?[topic.bind(s,0,
    "changes()=1 AND EXISTS(SELECT 1 FROM authored WHERE id=? AND sheet=?)",[s.id,sheet])]:[]]);
  if(!result.meta.changes){
    const prior=await repeated();
    if(!prior)throw new Problem(409,"选题或棋盘已更新，请重新打开。");
    return prior;
  }
  return info(s,false);
}

export async function createdBoard(db,id,config){
  const s=await db.prepare("SELECT * FROM authored WHERE id=? AND edition=?").bind(id,edition).first();
  if(!s||config.edition!==edition)throw new Problem(404,"未找到当前赛季的攻略。");
  return boardFromSeed(s,config);
}
export const createdScope=(section,id)=>[edition,section,id,"late"].join("/");
export function boardFromSeed(s,config){
  const {id}=s;
  const sheet=JSON.parse(s.sheet);
  const team={id,name:s.name,category:s.category,pieces:sheet.pieces,revision:0,updatedAt:new Date(s.created).toISOString()};
  return {...info(s,false),edition,team,scope:createdScope(s.section,id),fields,base:boardLayout(team),sheet,
    catalog:config.catalog,shared:[],build:config.build};
}
export function checkCreated(sheet,finalizing,action="发布"){
  if(!clean(sheet.copy.p_title,42)||!clean(sheet.copy.p_board,24))throw new Problem(400,"攻略标题限 42 字，棋盘名称限 24 字。");
  if(finalizing&&(!sheet.copy.p_open.trim()||!sheet.notes.trim()))
    throw new Problem(400,action+"前请在「攻略文案」补齐本盘说明和开局与转阵。");
}
