#!/usr/bin/env node
// Local AI -> private JSON preview. This process has no access to a manager session.
import { lstat, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkedGuideDraft, guideDraftEdition } from "../domain/guide-draft.ts";
import { commonHeroItems } from "../domain/hero-insights.ts";
import { itemAliases } from "../domain/roster-import.ts";
import { mixedForms, traitCounts, usedPopulation } from "../domain/team.ts";
import { legacyEmblemNames } from "../domain/trait-names.mjs";
import { unitSearchNames } from "../domain/unit-search.mjs";
import { season, boardsForBuild, readData, portable, researchBoards } from "./guide-draft-source.mjs";
import { evidenceQuery, offlineReview, onlineReview, sameWindow } from "./guide-draft-evidence.mjs";
import { draftPreview } from "./guide-draft-preview.mjs";

const help = `云顶笔记 · AI 攻略草稿
  ${portable?"node guide-draft.mjs":"npm run -s guide:draft --"} --research [--carry 主C] [--online] <名单.json|-> [--out 资料.json]
  ${portable?"node guide-draft.mjs":"npm run -s guide:draft --"} [--online] <输入.json|-> [--out 草稿.json] [--preview 核对.md]

默认读本地快照，将一份 tft-guide-draft/v1 草稿输出到标准输出。
--research  仅查资料。可输入完整终盘的棋子名数组或整份草稿，输出不能直接导入。
--carry     仅查资料时可指定名单中的主 C，查同版站内攻略的过渡原文和名单差异。
--online    仅将公开棋子、必备装备及统计条件传给 MetaTFT，按当前补丁只读查询。
--out       新建 UTF-8 JSON，不覆盖已有文件。省略时只输出 JSON。
--preview   与草稿同次生成本地私密核对单，保留四排站位、装备、文案与查数依据。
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

const unitMap=new Map(season.units.map(u=>[u.id,u]));
const unitName=id=>unitMap.get(id)?.name??id;
function routeTraits(ids,carry) {
  const pieces=ids.map(unitId=>({unitId,items:[],stars:1}));
  return traitCounts(pieces,season.units,season.traits,[]).filter(t=>t.active && t.level>1 &&
    t.countMode!=="stars" && unitMap.get(carry).traits.includes(t.id));
}

// Never borrow stats. The author names the carry, the guide must explicitly describe an opener,
// and the same carry trait breakpoint must be active on the two unmodified rosters.
export function guideSources(ctx,boards,carry) {
  const references=[],transitionSources=[];
  const requested=carry && !ctx.holders.length ? routeTraits(ctx.ids,carry) : [];
  for (const {carries,roster,...source} of boards) {
    if (roster.join(".")===ctx.ids.join(".")) { references.push(source); continue; }
    if (!requested.length || !carries.includes(carry) ||
        !/前期|开局|过渡|打工|暂带|先带/.test(source.opening??"")) continue;
    const level=usedPopulation(roster.map(unitId=>({unitId})));
    const sourceOnly=roster.filter(id=>!ctx.ids.includes(id));
    const draftOnly=ctx.ids.filter(id=>!roster.includes(id));
    if (level>ctx.level || Math.max(sourceOnly.length,draftOnly.length)!==1) continue;
    const shared=routeTraits(roster,carry).filter(t=>requested.some(r=>r.id===t.id && r.level===t.level));
    if (!shared.length) continue;
    const {notes,...reference}=source;
    transitionSources.push({...reference,level,carry:unitName(carry),shared:shared.map(t=>t.level+t.name),
      sourceOnly:sourceOnly.map(unitName),draftOnly:draftOnly.map(unitName)});
  }
  transitionSources.sort((a,b)=>a.level-b.level || b.shared.length-a.shared.length);
  return {references,transitionSources,
    referenceScope:"同名单攻略请另核对装备和打法。用 https://tftnotes.com 加 href 查看原盘。",
    transitionScope:!carry ? "已知主 C 时加 --carry 名称，核对站内过渡出处。" :
      ctx.holders.length ? "有纹章或人口装的条件盘只列同名单出处。" :
      transitionSources.length ? "同版、同主 C 且有共同羁绊档位的其他攻略。只核对原文和换人差异，不代表本盘的实际过渡、战绩或停搜时机。" :
      "未找到同主 C、同羁绊档位且有过渡原文的相近低级或同级盘。缺依据时请作者确认。"};
}

async function researchContext(ctx,review,boards,carry,trace) {
  const gear=await readData("item-wearers");
  const items=Object.fromEntries(Object.entries(gear.items).filter(([,v])=>sameWindow(v.url,ctx)));
  const common=commonHeroItems(itemMap,items,gear.minGames);
  const units=ctx.ids.map(id=>{
    const u=season.units.find(x=>x.id===id);
    return {unitId:id,name:u.name,cost:u.cost,...(u.unlock?.text && {unlock:u.unlock.text}),
      commonItems:(common[id]??[]).map(({itemId,games})=>({itemId,name:itemMap.get(itemId).name,games}))};
  });
  return {review,links:ctx.links,units,playerMatches:trace.playerMatches??[],
    interpretation:"固定盘只反映凑齐后的结算。开局、过渡和停搜条件须另查攻略或征询作者。",
    equipment:{source:"item-wearers.json · "+gear.source,observedOn:gear.date,version:gear.version,
      scope:"各棋子跨阵容的常用成装，按实戴场数排序。不能据此判定本盘最优搭配。"},
    ...guideSources(ctx,boards,carry)};
}

export async function createGuideDraft(input, {research=false, online=false, get, catalog, carry, trace={}}={}) {
  catalog??=await boardsForBuild();
  const {rules,meta}=catalog;
  if (meta.patch.seasonId!==guideDraftEdition || !season.id.startsWith(guideDraftEdition+"-") ||
      !season.id.endsWith("."+meta.patch.build)) throw Error("棋子目录与攻略草稿的赛季或版本不一致。");
  const draft=normalizeInput(input,rules,research);
  const ctx=evidenceQuery(draft.pieces,rules,meta);
  if (carry!==undefined) {
    if (!research) throw Error("--carry 只用于 --research 查资料。");
    carry=lookup(carry,"棋子");
    if (!ctx.ids.includes(carry)) throw Error("指定的主 C 必须在这份名单中。");
  }
  trace.links=ctx.links;
  trace.playerMatches=[];
  let review;
  if (online) review=await onlineReview(ctx,get,trace);
  else {
    const batch=await readData("guide-placement");
    const report=await readData("lineup-discoveries").catch(e=>{if (e.code!=="ENOENT") throw e;});
    review=offlineReview(ctx,batch,report,trace);
  }
  if (research) return researchContext(ctx,review,researchBoards(catalog),carry,trace);
  const missing=[["notes","本盘说明"],["opening","开局与转阵"],["play","运营与搜牌"],["alternatives","装备与变阵"]]
    .filter(([field])=>!draft[field]).map(([,label])=>label);
  if (missing.length) review.warnings.push("请确认并补齐"+missing.join("、")+"。");
  return checkedGuideDraft({...draft,review},rules);
}

async function main() {
  const {values,positionals}=parseArgs({allowPositionals:true,options:{
    help:{type:"boolean",short:"h"},research:{type:"boolean"},online:{type:"boolean"},out:{type:"string"},
    carry:{type:"string"},preview:{type:"string"},
  }});
  if (values.help || positionals[0]==="help") { console.log(help); return; }
  if (positionals.length!==1) throw Error(help);
  const file=positionals[0];
  const out=values.out!==undefined ? resolve(values.out) : undefined;
  if (out && !/\.json$/i.test(out)) throw Error("--out 请指定新的 .json 文件。");
  const preview=values.preview!==undefined ? resolve(values.preview) : undefined;
  if (preview && (values.research || !/\.md$/i.test(preview))) throw Error("--preview 仅在生成草稿时使用，请指定新的 .md 文件。");
  // Check both outputs before an online lookup. Exclusive writes also protect against races.
  for (const path of [out,preview].filter(Boolean)) {
    if (await lstat(path).catch(e=>{if(e.code!=="ENOENT") throw e;}))
      throw Error("输出文件已存在，请另选文件名。");
  }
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
  const trace={};
  const result=await createGuideDraft(input,{...values,trace});
  const json=JSON.stringify(result,null,2)+"\n";
  if (preview) await writeFile(preview,draftPreview(result,trace,unitMap,itemMap),{encoding:"utf8",flag:"wx",mode:0o600});
  if (out) await writeFile(out,json,{encoding:"utf8",flag:"wx",mode:0o600});
  else process.stdout.write(json);
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  main().catch(e=>{
    console.error(e.code==="EEXIST" ? "输出文件已存在，请另选文件名。" : e.message);
    process.exitCode=2;
  });
}
