import { collect, queryFor } from "./sample.mjs";
import { latestMatch } from "./topic-match.mjs";
import { acceptScout, recordBatch } from "./topic-sync.mjs";
import { recentTrendTopics } from "../domain/owner-inbox-sources.ts";
import { rankLabel } from "../domain/rank-scope.mjs";
import { usedPopulation } from "../domain/team.ts";

const stamp=value=>Date.parse(value.replace(" ","T")+":00+08:00");
const dayStart=day=>Date.parse(day+"T00:00:00+08:00");
const path="https://raw.githubusercontent.com/Evenstar-tools/tft-comp-notes-public/main/site/data/";

async function published(file,get){
  const response=await get(path+file+".json",{redirect:"manual",signal:AbortSignal.timeout(8000)});
  if(!response.ok||Number(response.headers.get("content-length"))>5000000)throw Error("public source");
  return response.json();
}

function exactQuery(roster,meta){
  const pieces=roster.map(unitId=>({unitId,items:[]}));
  if(roster.length<6||usedPopulation(pieces)>10)throw Error("roster");
  return queryFor({edition:meta.patch.seasonId,build:meta.patch.build,shared:[],team:{},catalog:{items:{}}},
    {pieces,conditions:[]},meta);
}
function exactEvidence(counts,query,patch) {
  const games=counts.reduce((n,v)=>n+v,0);
  const url=new URL("https://www.metatft.com/explorer");
  const q=new URLSearchParams(query.params);
  url.searchParams.set("set","TFTSet"+patch.label.split(".")[0]);
  url.searchParams.set("tab","comps");
  for(const k of ["queue","patch","b_patch","days","rank","level","duplicate_unit_count"])
    url.searchParams.set(k,q.get(k));
  for(const unit of q.getAll("unit_unique"))url.searchParams.append("unit",unit);
  const info=[rankLabel(q.get("rank"))+" · "+q.get("level")+" 级完整盘",games.toLocaleString("zh-CN")+" 场"];
  const variant={games};
  if(games>=100){
    const mean=counts.reduce((n,v,i)=>n+(i+1)*v,0)/games;
    const top4=counts.slice(0,4).reduce((n,v)=>n+v,0)/games;
    Object.assign(variant,{mean,top4});
    info.push("均名 "+mean.toFixed(2),"前四 "+(100*top4).toFixed(1)+"%");
  }
  return {proof:info.join(" · ")+" "+url.href,facts:{variant}};
}

// Fresh ranked data can change the relative strength of a board even when
// it no longer appears in the shortlist. Never touch the publication queue.
async function follow(db,window,source,get,now) {
  const {patch,daily}=window, start=dayStart(daily);
  if(!Number.isFinite(start)||start>now||now-start>=2*86400000)return;
  const {results}=await db.prepare("SELECT t.uid,t.revision,json_extract(t.doc,'$.roster') AS roster FROM owner_topics t "+
    "LEFT JOIN topic_rechecks q ON t.uid=q.uid WHERE t.edition=? AND t.build=? AND "+
    "(q.uid IS NULL OR q.day<? OR (q.day=? AND q.attempts<4 AND q.due<=?)) "+
    "AND json_array_length(t.doc,'$.roster') BETWEEN 6 AND 10 AND json_extract(t.doc,'$.status')<>'搁置' "+
    "AND NOT EXISTS (SELECT 1 FROM topic_evidence e WHERE e.uid=t.uid AND "+
    "(e.channel='exact' AND e.period=? OR e.channel='scout' AND e.stamp>=? AND instr(e.evidence,'完整盘 ')>0)) "+
    "ORDER BY COALESCE(q.attempts,0),t.updated DESC LIMIT 3").bind(patch.seasonId,patch.build,daily,daily,now,daily,start).all();
  if(!results.length)return;
  const meta=await source("cohort");
  if(meta.patch.build!==patch.build||meta.patch.seasonId!==patch.seasonId||meta.patch.label!==patch.label)throw Error("cohort");
  for(const row of results){
    const claimed=await db.prepare("INSERT INTO topic_rechecks(uid,day,due,attempts) VALUES(?,?,?,1) "+
      "ON CONFLICT(uid) DO UPDATE SET day=excluded.day,due=excluded.due,"+
      "attempts=CASE WHEN day<excluded.day THEN 1 ELSE attempts+1 END "+
      "WHERE day<excluded.day OR (day=excluded.day AND attempts<4 AND due<=?)")
      .bind(row.uid,daily,now+1800000,now).run();
    if(!claimed.meta.changes)continue;
    const query=exactQuery(JSON.parse(row.roster),meta);
    const {counts}=await collect(query,get);
    const value=exactEvidence(counts,query,patch);
    if(counts.some(Boolean)){
      const {results:past}=await db.prepare("SELECT json_extract(doc,'$.proof') AS proof FROM owner_topics WHERE uid=? "+
        "UNION ALL SELECT json_extract(evidence,'$.proof') AS proof FROM topic_evidence WHERE uid=? AND stamp>=?")
        .bind(row.uid,row.uid,now-2*86400000).all();
      const skip=past.flatMap(p=>[...p.proof.matchAll(/\?match=([A-Z0-9]+_\d+)/gi)].map(m=>m[1]));
      // A hidden profile or unavailable match must never discard verified counts.
      const link=await latestMatch(query,get,now,skip).catch(()=>"");
      if(link)value.proof+="\n"+link;
    }
    await db.prepare("INSERT INTO topic_evidence(uid,channel,stamp,received,fresh,evidence,period) "+
      "SELECT t.uid,'exact',?,?,0,?,? FROM owner_topics t JOIN topic_rechecks q ON q.uid=t.uid "+
      "WHERE t.uid=? AND t.build=? AND t.revision=? AND q.day=? AND json_extract(t.doc,'$.status')<>'搁置' "+
      "ON CONFLICT(uid,channel,stamp) DO NOTHING")
      .bind(now,now,JSON.stringify(value),daily,row.uid,patch.build,row.revision,daily).run();
  }
}

// Reuse the manager's existing tick. Check deployed identifiers first; the
// public files can run ahead of production while a deployment is in progress.
export async function refreshTopics(db,source,get=fetch,now=Date.now()){
  const window=await source("refresh-window");
  const {patch,at,trend,reviewed}=window;
  if(!patch?.seasonId?.endsWith("-live")||String(patch.queue)!=="1100")return;
  const {results:runs}=await db.prepare("SELECT channel,stamp FROM topic_runs WHERE edition=? AND build=?")
    .bind(patch.seasonId,patch.build).all();
  const due=(channel,time)=>time>(runs.find(r=>r.channel===channel)?.stamp??0);
  const tasks=[];
  if(trend&&due("trend",Date.parse(at)))tasks.push(async()=>{
    const raw=await published("comp-trends",get);
    const config=await source("authoring");
    if (config.edition!==patch.seasonId || config.build!==patch.build) throw Error("cohort");
    const docs=recentTrendTopics(raw,config,trend);
    await recordBatch(db,config,"trend",at,docs,now);
  });
  if(reviewed&&due("scout",stamp(reviewed)))tasks.push(async()=>{
    const raw=await published("lineup-discoveries",get);
    if(raw.asOf!==reviewed)throw Error("not deployed");
    await acceptScout(db,await source("authoring"),patch,raw,now);
  });
  const results=await Promise.allSettled(tasks.map(run=>run()));
  await follow(db,window,source,get,now);
  if(results.some(r=>r.status==="rejected"))throw Error("incomplete");
}
