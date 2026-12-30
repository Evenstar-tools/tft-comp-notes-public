import { z } from "zod";
import { Problem } from "../pilot/storage.mjs";
import { edition } from "./authored.mjs";
import { guideBoardMoves } from "../domain/guide-identities.ts";

const scope=edition+"/home";
const blank={introTitle:"",intro:"",blocks:["intro","recommendations"]};
const sentence=n=>z.string().max(n).trim().refine(t=>!/[<>]|https?:\/\/|[\x00-\x09\x0b-\x1f]/i.test(t));
const order=z.number().int().min(1).max(500);
const fieldsSchema=z.strictObject({
  bannerTitle:sentence(24).optional(), cardTitles:z.record(z.uuid(),sentence(32)).optional(),
  introTitle:sentence(120),intro:sentence(1800),
  blocks:z.union([z.tuple([z.literal("intro"),z.literal("recommendations")]),z.tuple([z.literal("recommendations"),z.literal("intro")])]),
  cardNotes:z.record(z.uuid(),sentence(240)).optional(),
  tierConditions:z.record(z.uuid(),sentence(18)).optional(),
  tierPlacements:z.record(z.uuid(),z.strictObject({tier:z.enum(["t0","t1","t2","trap","hero-augment","unranked"]),position:order.optional()})).optional(),
  recommendations:z.array(z.strictObject({teamId:z.uuid(),sectionId:z.string().max(100),
    override:z.enum(["pin","include","exclude"]).optional(),group:z.enum(["featured","fast8","fast9","reroll","heroAugment"]).optional(),
    tier:z.enum(["OP","S+","S","S-","A+","A","A-","B","C"]).optional(),position:order.optional(),
    timing:sentence(240).optional(),upgrade:sentence(240).optional()})).max(260).optional()
});
export function validateHome(input,boards,tiers){
  const parsed=fieldsSchema.safeParse(input);
  if(!parsed.success)throw new Problem(400,"请核对字数、排位和选项，文案限纯文字。");
  const f=parsed.data,ids=new Map(boards.filter(b=>!b.unpublished).map(b=>[b.id,b.section]));
  const seen=new Set();
  for(const r of f.recommendations??[]){
    // A published layout or saved revision can predate a documented board move.
    const current=ids.get(r.teamId);
    if(current!==r.sectionId&&guideBoardMoves.some(move=>move.from===r.sectionId&&move.to===current&&move.teamIds.includes(r.teamId)))r.sectionId=current;
    if(!current||current!==r.sectionId||seen.has(r.teamId))throw new Problem(400,"请选择已发布的棋盘，每盘只能设置一次推荐。");
    if(r.position>({featured:9,heroAugment:2}[r.group]??8))throw new Problem(400,"这个推荐位置超出了分组上限。");
    seen.add(r.teamId);
  }
  if(Object.keys(f.cardTitles??{}).some(k=>!ids.has(k))||Object.keys(f.cardNotes??{}).some(k=>!ids.has(k))||
    Object.keys(f.tierConditions??{}).some(k=>!tiers.some(([id])=>id===k))||
    Object.keys(f.tierPlacements??{}).some(k=>!tiers.some(([,id])=>id===k)))
    throw new Problem(409,"首页名单已变化，请重新核对棋盘和梯队。");
  return f;
}
export async function homeState(db){
  const [head,history]=await db.batch([
    db.prepare("SELECT rev,action,layout FROM edits WHERE scope=? ORDER BY rev DESC LIMIT 1").bind(scope),
    db.prepare("SELECT rev,created,layout FROM edits WHERE scope=? AND action<>'draft' ORDER BY rev DESC LIMIT 12").bind(scope)
  ]);
  const row=head.results[0];
  const versions=history.results.map(r=>({version:r.rev,created:r.created,fields:JSON.parse(r.layout)}));
  return {revision:row?.rev??0,fields:row?JSON.parse(row.layout):blank,draft:row?.action==="draft",
    versions:[...versions,{version:0,fields:blank}]};
}
export async function saveHome(db,input,boards,tiers){
  const {action,operation,revision,target}=input;
  const conflict=()=>new Problem(409,"其他窗口已更新首页，请保留文字，重新打开首页排版后核对。");
  if(!["publish","draft","restore"].includes(action)||!z.uuid().safeParse(operation).success||
    !Number.isSafeInteger(revision)||revision<0)throw new Problem(400,"首页保存参数无效。");
  const state=await homeState(db);
  const prev=await db.prepare("SELECT rev,action,layout,target FROM edits WHERE scope=? AND operation=?").bind(scope,operation).first();
  const restore=action==="restore",rev=revision+1;
  const fields=validateHome(restore?state.versions.find(v=>v.version===target)?.fields:input.fields,boards,tiers);
  const value=JSON.stringify(fields);
  if(prev){
    if(prev.rev!==rev||prev.action!==action||prev.layout!==value||prev.target!==(restore?target:null))throw conflict();
    return {version:rev};
  }
  if(state.revision!==revision)throw conflict();
  const batch=[db.prepare(`INSERT INTO edits(scope,rev,operation,action,source,layout,target,created)
    SELECT ?,?,?,?,'{}',?,?,? WHERE COALESCE((SELECT MAX(rev) FROM edits WHERE scope=?),0)=?`)
    .bind(scope,rev,operation,action,value,restore?target:null,Date.now(),scope,revision)];
  if(action!=="draft")batch.push(db.prepare(`INSERT INTO feed(edition,body)
    SELECT ?,json_set(COALESCE((SELECT body FROM feed WHERE edition=?),'{"boards":{},"stories":{}}'),'$.home',json(?))
    WHERE EXISTS(SELECT 1 FROM edits WHERE scope=? AND rev=? AND operation=?)
    ON CONFLICT(edition) DO UPDATE SET body=excluded.body`)
    .bind(edition,edition,JSON.stringify({version:rev,fields}),scope,rev,operation));
  const written=await db.batch(batch);
  if(!written[0].meta.changes)throw conflict();
  return {version:rev};
}
