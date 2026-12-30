// Read-only evidence for a proposed board. Never promote a system, a core or a similar board.
import { familyPickRate } from "../domain/guide-family-stats.ts";
import { fixedBoardPlacementDetail } from "../domain/guide-placement.ts";
import { normalizeRank, rankLabel } from "../domain/rank-scope.mjs";
import { collect, queryFor } from "./sample.mjs";

const high = { CHALLENGER: "王者", GRANDMASTER: "宗师" };
const highRank = Object.keys(high).join(",");
const equal = (a, b) => Array.isArray(a) && a.length === b.length &&
  [...a].sort().every((v, i) => v === b[i]);
const natural = n => Number.isSafeInteger(n) && n >= 0;
const safeName = s => typeof s === "string" && /^[^#<>\x00-\x1f]+#[^#<>\x00-\x1f]+$/u.test(s) && s.length <= 80;
const sum = ns => ns.reduce((a,b) => a+b, 0);
const localTime = ms => new Date(ms + 8*3600000).toISOString().slice(0,16).replace("T"," ");
const fields = ["queue","patch","b_patch","days","rank"];
const toUrl = (tab, set, params) => {
  const u = new URL("https://www.metatft.com/explorer");
  u.search = new URLSearchParams({set,tab});
  for (const [k,v] of params) {
    if (["compact","formatnoarray","permit_filter_adjustment"].includes(k)) continue;
    u.searchParams.append(k === "unit_unique" ? "unit" : k, v);
  }
  return u;
};

// The same fixed-roster filters as a newly authored board, including emblem and team-size holders.
export function evidenceQuery(pieces, rules, meta) {
  const {patch} = meta;
  const board = {build:patch.build, edition:patch.seasonId, team:{}, shared:[], catalog:rules};
  const query = queryFor(board, {pieces,conditions:[]}, meta);
  const params = new URLSearchParams(query.params);
  const highParams = new URLSearchParams(params);
  highParams.set("rank",highRank);
  const overall = new URLSearchParams(params);
  for (const k of [...overall.keys()]) if (!fields.includes(k) &&
    !["compact","formatnoarray","permit_filter_adjustment"].includes(k)) overall.delete(k);
  const set = "TFTSet"+patch.seasonId.match(/^s(\d+)-live$/)[1];
  const level = Number(params.get("level"));
  const holders = [...params].filter(([k])=>k.startsWith("sf[")).map(([,v])=>v.split("&").map(id=>id.slice(0,-2)));
  return {patch,query,params,highParams,overall,set,level,holders,ids:pieces.map(p=>p.unitId).sort(),
    links:{fixed:toUrl("comps",set,params).href, high:toUrl("recent_matches",set,highParams).href,
      total:toUrl("units",set,overall).href}};
}

function reviewFor(ctx, source) {
  const {patch,level,holders} = ctx;
  return {patch:patch.label,build:patch.build,rank:rankLabel(patch.tierFilter),days:patch.patchWindowDays,
    source,observedOn:null,scope:"国际服排位 · "+level+" 级固定名单，不限星级与普通装备"+
      (holders.length ? "，锁定纹章和人口装的佩戴者" : "，不限纹章与人口装"),
    mean:null,top4Rate:null,winRate:null,games:null,playRate:null,totalFinishes:null,players:null,warnings:[]};
}

function applyCounts(r, ctx, counts, date, total) {
  if (!Array.isArray(counts) || counts.length!==8 || !counts.every(natural) || !natural(sum(counts))) {
    r.warnings.push("名次分布无效，未采用这批战绩。");
    return;
  }
  const games = sum(counts);
  const reading = fixedBoardPlacementDetail({url:ctx.links.fixed, games, placementCounts:counts});
  r.observedOn = date;
  r.games = games;
  r.mean = reading.mean ?? null;
  r.top4Rate = reading.topFourRate ?? null;
  r.winRate = reading.winRate ?? null;
  if (!games) r.warnings.push("精确查询返回零场，未计算名次与胜率。");
  else if (games<50) r.warnings.push("固定盘不足 50 场，仅列场数。");
  else if (games<100) r.warnings.push("少量样本，均名与登顶率只反映已成型的对局。");
  const rate = familyPickRate(games,total);
  if (rate===null) r.warnings.push("没有可核对的同批结算总席位，出场率留空。");
  else if (games>=50) { r.totalFinishes=total; r.playRate=rate; }
}

function sameQuery(a, b) {
  if (!URL.canParse(a)) return false;
  const u = new URL(a), v = new URL(b);
  const keys = url => [...url.searchParams].map(([k,x])=>JSON.stringify([k,k==="rank"?normalizeRank(x):x])).sort();
  return u.origin===v.origin && u.pathname===v.pathname && equal(keys(u),keys(v));
}

export function sameWindow(url,ctx) {
  if (!URL.canParse(url)) return false;
  const p = new URL(url).searchParams;
  return p.get("set")===ctx.set && fields.every(k=>p.getAll(k).length===1 &&
    (k==="rank" ? normalizeRank(p.get(k))===ctx.params.get(k) : p.get(k)===ctx.params.get(k)));
}

// refresh-guide-distributions.py captures one *unfiltered* Explorer total per full refresh.
// It persists that common denominator only on active system cores, never on family clusters.
function denominator(batch, ctx, day) {
  if (batch.date!==day || !batch.fullUpdatedAt?.startsWith(day+"T")) return;
  const totals = new Set(batch.records.filter(x=>x.systemSample && x.conditions?.kind==="core" &&
    x.conditions.population==null && !x.retainedReason && !x.sourcePeriod && !x.windowHours &&
    x.observedOn===day && (!x.build || x.build===ctx.patch.build) && sameWindow(x.url,ctx) &&
    x.totalFinishes!=null).map(x=>x.totalFinishes));
  if (totals.size===1) return [...totals][0];
}

function localPlayers(ctx, report, row, trace) {
  const {games,lobbies,playerCount,truncated} = row;
  if (!sameQuery(row.source,ctx.links.high) || ![games,lobbies,playerCount].every(natural) ||
      !playerCount || playerCount>games || !lobbies || lobbies>games || games>8*lobbies ||
      typeof truncated!=="boolean") return null;
  if (!Array.isArray(row.examples)) return null;
  const seats=row.examples.filter(e=>/^[A-Z0-9]+_[0-9]+$/.test(e.matchId) && e.matchId.startsWith(e.region+"_") &&
    safeName(e.name) && /^(王者|宗师)( |$)/u.test(e.rank) && natural(e.placement) && e.placement>0 && e.placement<=8 &&
    Array.isArray(e.units) && equal(e.units.map(u=>u.id),ctx.ids) && Array.isArray(e.lobby) &&
    e.lobby.some(s=>s.level===ctx.level && s.placement===e.placement && equal(s.units,ctx.ids))).slice(0,3);
  const examples=seats.map(({name,region,rank,placement,at})=>({name,region,rank,placement,at}));
  trace.playerMatches=seats.map(e=>e.matchId);
  return examples.length ? {asOf:report.asOf,games,lobbies,playerCount,truncated,examples} : null;
}

export function offlineReview(ctx, batch, report, trace={}) {
  const r = reviewFor(ctx,"仓库快照");
  const {patch,ids,level,links} = ctx;
  const active = batch.build===patch.build && batch.patch==="Ranked "+patch.label &&
    batch.queue==="RANKED" && batch.edition===patch.seasonId+"-"+patch.metaTftPatch.patch;
  const rows = active ? batch.records.filter(x=>x.conditions?.kind==="full" && x.population===level &&
    x.conditions.population===level && equal(x.roster,ids) && !x.sourcePeriod && !x.queryParts &&
    !x.retainedReason && !x.windowHours && !x.referencesAugment && (!x.build || x.build===patch.build) &&
    x.observedOn===batch.date && sameQuery(x.url,links.fixed)) : [];
  const first = rows[0];
  if (first && rows.every(x=>x.games===first.games && Array.isArray(x.placementCounts) &&
      x.games===sum(x.placementCounts) && JSON.stringify(x.placementCounts)===JSON.stringify(first.placementCounts))) {
    r.source = "MetaTFT · guide-placement.json";
    applyCounts(r,ctx,first.placementCounts,first.observedOn,denominator(batch,ctx,first.observedOn));
  } else if (first) r.warnings.push("同一名单的场次或名次分布冲突，未采用固定盘快照。");
  if (!active) r.warnings.push("固定盘快照与当前赛季、补丁或构建不一致，不能跨版本比较。");

  const match = report?.build===patch.build && report.patch===patch.label &&
    fields.every(k=>report.scope?.[k]===ctx.params.get(k)) &&
    report.results.find(x=>x.id===ids.join(".") && x.level===level);
  if (match) {
    r.players=localPlayers(ctx,report,match,trace);
    const variant=match.stats?.variant;
    if (!first && natural(variant?.games) && sameQuery(variant.url,links.fixed)) {
      r.source="MetaTFT · lineup-discoveries.json";
      r.observedOn=report.asOf.slice(0,10);
      r.games=variant.games;
      if (variant.games>=100 && variant.mean>=1 && variant.mean<=8) {
        r.mean=variant.mean;
        if (Number.isFinite(variant.top4) && variant.top4>=0 && variant.top4<=1) r.top4Rate=variant.top4;
      }
      r.warnings.push("高分复核附带的固定盘缺少名次分布与总席位，登顶率和出场率留空。");
    }
  }
  if (r.games===null) r.warnings.push("本地缺少同补丁、段位、人口、名单及装备条件一致的固定盘样本。");
  if (!r.players) r.warnings.push("本地未匹配同条件的宗师、王者对局，不能据此判断无人使用。");
  else if (r.players.truncated) r.warnings.push("高分样本已截断，人数仅代表已返回的对局。");
  return r;
}

function recentPlayers(ctx, hits, now, trace) {
  const start = Math.max(Date.parse(ctx.patch.effectiveAt),now-ctx.patch.patchWindowDays*86400000);
  const seats = new Map();
  for (const g of hits) {
    const tier = typeof g?.summoner_rating==="string" && g.summoner_rating.split(" ")[0];
    if (!Object.hasOwn(high,tier) || g.set!==ctx.set || String(g.queue)!==ctx.params.get("queue") ||
        g.patch!==ctx.params.get("patch") || g.b_patch_version!==ctx.params.get("b_patch") ||
        !natural(g.__time) || g.__time<start || g.__time>now || String(g.level)!==String(ctx.level) ||
        !natural(g.placement) || !g.placement || g.placement>8 || !safeName(g.riot_id) ||
        !/^[A-Z0-9]+_[0-9]+$/.test(g.match_id) || !g.match_id.startsWith(g.server+"_") ||
        !Array.isArray(g.unit_tier_numitems) || !g.unit_tier_numitems.every(v=>typeof v==="string") ||
        !equal(g.unit_tier_numitems.map(v=>v.replace(/_\d+_\d+$/,"")),ctx.query.fixed)) continue;
    if (!ctx.holders.every(([unit,item])=>g.unit_buildNames?.some(v=>{
      const [u,items] = v.split("&");
      return unit===u && items?.split("|").includes(item);
    }))) continue;
    seats.set(g.match_id+"/"+g.placement,g);
  }
  const rows=[...seats.values()].sort((a,b)=>b.__time-a.__time);
  if (!rows.length) return null;
  const players=new Set(rows.map(g=>g.server+"/"+g.riot_id));
  const examples=[];
  trace.playerMatches=[];
  for (const g of [rows[0],rows.find(g=>g.placement>4),...rows]) {
    if (!g || examples.some(e=>e.name===g.riot_id && e.region===g.server)) continue;
    examples.push({name:g.riot_id,region:g.server,rank:high[g.summoner_rating.split(" ")[0]],
      placement:g.placement,at:localTime(g.__time)});
    trace.playerMatches.push(g.match_id);
    if (examples.length===3) break;
  }
  return {asOf:localTime(now),games:rows.length,lobbies:new Set(rows.map(g=>g.match_id)).size,
    playerCount:players.size,truncated:hits.length>=100,examples};
}

// Only send generated filters to these three public endpoints. No input strings, credentials,
// profile lookups, retries or redirections. A failed request is never silently filled from disk.
export async function onlineReview(ctx, get=fetch, trace={}) {
  const r = reviewFor(ctx,"MetaTFT · Explorer 在线查询");
  let limited=false;
  async function read(url,opts) {
    const res=await get(url,{...opts,credentials:"omit"});
    limited=res.status===429;
    if (!res.ok) throw Error("HTTP "+res.status);
    const payload=await res.json();
    if (payload.error || payload.filter_adjustment || !Array.isArray(payload.data)) throw Error("查询条件或响应异常");
    if (url.includes("/exact_units_traits2?") && payload.data.length &&
        !payload.data.some(x=>equal(x.units_traits?.split("|")[0].split("&"),ctx.query.fixed)))
      throw Error("只返回了其他名单。");
    return {ok:true,json:async()=>payload};
  }
  let sample,total;
  try {
    sample=await collect(ctx.query,read);
  } catch {
    r.warnings.push("在线固定盘查询失败或来源调整了条件，未使用本地旧数。");
  }
  if (sample && !limited) {
    try {
      const overall=await collect({...ctx.query,flex:true,params:ctx.overall.toString()},read);
      if (new Date(overall.at).toISOString().slice(0,10)===new Date(sample.at).toISOString().slice(0,10))
        total=sum(overall.counts);
    } catch { /* No matching denominator. applyCounts will explain the missing rate. */ }
    applyCounts(r,ctx,sample.counts,new Date(sample.at).toISOString().slice(0,10),total);
  }
  if (!limited) {
    try {
      const response=await read("https://api-hc.metatft.com/tft-explorer-api/recent_matches?"+ctx.highParams,
        {redirect:"manual",signal:AbortSignal.timeout(14000),headers:{Accept:"application/json"}});
      r.players=recentPlayers(ctx,(await response.json()).data,Date.now(),trace);
      if (!r.players) r.warnings.push("近期对局中未核到本人为宗师或王者且同条件的使用者。");
      else if (r.players.truncated) r.warnings.push("高分接口仅返回最近 100 条，人数仅代表已核实的席位。");
    } catch { r.warnings.push("高分对局查询失败，使用者留空。"); }
  }
  if (limited) r.warnings.push("MetaTFT 已限流，本次查询已停止。");
  return r;
}
