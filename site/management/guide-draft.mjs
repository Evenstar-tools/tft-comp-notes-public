#!/usr/bin/env node
// Local AI -> private JSON preview. This process has no access to a manager session.
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkedGuideDraft, guideDraftEdition } from "../domain/guide-draft.ts";
import { commonHeroItems } from "../domain/hero-insights.ts";
import { itemAliases } from "../domain/roster-import.ts";
import { mixedForms, usedPopulation } from "../domain/team.ts";
import { legacyEmblemNames } from "../domain/trait-names.mjs";
import { unitSearchNames } from "../domain/unit-search.mjs";
import { season, boardsForBuild, readData, portable } from "./guide-draft-source.mjs";
import { evidenceQuery, offlineReview, onlineReview, sameWindow } from "./guide-draft-evidence.mjs";

const help = `云顶笔记 · AI 攻略草稿
  ${portable?"node guide-draft.mjs":"npm run -s guide:draft --"} [--research] [--online] <输入.json|-> [--out 新文件.json]

默认读本地快照，将一份 tft-guide-draft/v1 草稿输出到标准输出。
--research  仅查资料。可输入完整终盘的棋子名数组或整份草稿，输出不能直接导入。
--online    仅将公开棋子、必备装备及统计条件传给 MetaTFT，按当前补丁只读查询。
--out       新建 UTF-8 JSON，不覆盖已有文件。省略时只输出 JSON。
-           从标准输入读取 UTF-8 JSON。
口述由调用方 AI 整理，见 ${portable?"使用说明.md":"management/guide-draft.md"} 和 guide-draft.example.json。
检查站位、装备和文案后由本人导入，CLI 不登录、不上传、不发布。`;

const key = v => v.normalize("NFKC").toLowerCase().replace(/[\s·'’().（）/_-]/g,"");
const itemMap = new Map(season.items.map(i=>[i.id,i]));
const itemNames = {...legacyEmblemNames,...itemAliases};

function lookup(value, kind) {
  if (typeof value!=="string" || !value.trim()) throw Error("请提供"+kind+"名称或编号。");
  const unit=kind==="棋子";
  const choices=unit ? season.units : season.items;
  const exact=choices.find(x=>x.id===value);
  if (exact) return exact.id;
  const name=key(!unit && Object.hasOwn(itemNames,value) ? itemNames[value] : value);
  const matches=choices.filter(x=>(unit ? unitSearchNames(x) : [x.id,x.name]).some(n=>n && key(n)===name));
  if (matches.length===1) return matches[0].id;
  const message=matches.length ? "有多个匹配，请指定 "+matches.map(x=>x.id).join(" 或 ") : "不在当前赛季资料中";
  throw Error(kind+"「"+value+"」"+message+"。");
}

function normalizeInput(input, rules, research) {
  if (research && Array.isArray(input)) {
    const pieces=input.map(value=>({unitId:lookup(value,"棋子"),items:[]}));
    if (!pieces.length || usedPopulation(pieces)>10 || mixedForms(pieces) ||
        new Set(pieces.map(p=>p.unitId)).size!==pieces.length)
      throw Error("请核对完整名单、重复棋子、阿卡丽形态和人口。");
    return {pieces};
  }
  if (!Array.isArray(input?.pieces)) throw Error("请按样例提供 pieces 棋盘，查资料也可用 --research 输入棋子名数组。");
  const pieces=input.pieces.map((p,i)=>{
    if (!Array.isArray(p?.items)) throw Error("第 "+(i+1)+" 名棋子缺少装备数组，未带装写 []。");
    return {...p,unitId:lookup(p.unitId,"棋子"),items:p.items.map(v=>lookup(v,"装备"))};
  });
  // Re-running a draft always replaces the old evidence. Never accept user-provided statistics.
  return checkedGuideDraft({notes:"",opening:"",play:"",alternatives:"",...input,pieces,review:undefined},rules);
}

async function researchContext(ctx,review,boards) {
  const gear=await readData("item-wearers");
  const items=Object.fromEntries(Object.entries(gear.items).filter(([,v])=>sameWindow(v.url,ctx)));
  const common=commonHeroItems(itemMap,items,gear.minGames);
  const units=ctx.ids.map(id=>{
    const u=season.units.find(x=>x.id===id);
    return {unitId:id,name:u.name,cost:u.cost,...(u.unlock?.text && {unlock:u.unlock.text}),
      commonItems:(common[id]??[]).map(({itemId,games})=>({itemId,name:itemMap.get(itemId).name,games}))};
  });
  const references=[];
  for (const board of boards.values()) {
    if (board.team.flexSlots?.length || board.team.guideOnly ||
        board.sheet.pieces.map(p=>p.unitId).sort().join(".")!==ctx.ids.join(".")) continue;
    references.push({title:board.title,name:board.name,boardId:board.id,
      notes:board.sheet.notes,opening:Object.values(board.sheet.copy)[0],href:board.href+"&rum_ignore=1"});
  }
  return {review,links:ctx.links,units,
    interpretation:"固定盘只反映凑齐后的结算。开局、过渡和停搜条件须另查攻略或征询作者。",
    equipment:{source:"item-wearers.json · "+gear.source,observedOn:gear.date,version:gear.version,
      scope:"各棋子跨阵容的常用成装，按实戴场数排序。不能据此判定本盘最优搭配。"},
    references,referenceScope:"同名单的攻略线索，须逐盘核对装备条件与运营。用 https://tftnotes.com 加 href 查看原盘。"};
}

export async function createGuideDraft(input, {research=false, online=false, get, catalog}={}) {
  const {rules,meta,boards}=catalog ?? await boardsForBuild();
  if (meta.patch.seasonId!==guideDraftEdition || !season.id.startsWith(guideDraftEdition+"-") ||
      !season.id.endsWith("."+meta.patch.build)) throw Error("棋子目录与攻略草稿的赛季或版本不一致。");
  const draft=normalizeInput(input,rules,research);
  const ctx=evidenceQuery(draft.pieces,rules,meta);
  let review;
  if (online) review=await onlineReview(ctx,get);
  else {
    const batch=await readData("guide-placement");
    const report=await readData("lineup-discoveries").catch(e=>{if (e.code!=="ENOENT") throw e;});
    review=offlineReview(ctx,batch,report);
  }
  if (research) return researchContext(ctx,review,boards);
  const missing=[["notes","本盘说明"],["opening","开局与转阵"],["play","运营与搜牌"],["alternatives","装备与变阵"]]
    .filter(([field])=>!draft[field]).map(([,label])=>label);
  if (missing.length) review.warnings.push("请确认并补齐"+missing.join("、")+"。");
  return checkedGuideDraft({...draft,review},rules);
}

async function main() {
  const {values,positionals}=parseArgs({allowPositionals:true,options:{
    help:{type:"boolean",short:"h"},research:{type:"boolean"},online:{type:"boolean"},out:{type:"string"},
  }});
  if (values.help || positionals[0]==="help") { console.log(help); return; }
  if (positionals.length!==1) throw Error(help);
  const file=positionals[0];
  const out=values.out!==undefined ? resolve(values.out) : undefined;
  if (out && !/\.json$/i.test(out)) throw Error("--out 请指定新的 .json 文件。");
  let text="";
  if (file==="-") {
    process.stdin.setEncoding("utf8");
    for await (const chunk of process.stdin) text+=chunk;
  } else text=await readFile(file,"utf8");
  let input;
  try { input=JSON.parse(text.replace(/^\uFEFF/,"")); }
  catch { throw Error("输入必须是 UTF-8 JSON，请参考 guide-draft.example.json。"); }
  // The existing management catalog resolves data/ relative to site/. Preserve the caller's file paths.
  if (!portable) process.chdir(fileURLToPath(new URL("../",import.meta.url)));
  const result=await createGuideDraft(input,values);
  const json=JSON.stringify(result,null,2)+"\n";
  if (out) await writeFile(out,json,{encoding:"utf8",flag:"wx",mode:0o600});
  else process.stdout.write(json);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  main().catch(e=>{
    console.error(e.code==="EEXIST" ? "输出文件已存在，请另选文件名。" : e.message);
    process.exitCode=2;
  });
}
