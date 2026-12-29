import { cleanTopic } from "../domain/owner-topics.ts";
import { inboxSources } from "../domain/owner-inbox-sources.ts";
import { normalizeRank } from "../domain/rank-scope.mjs";
import { Problem } from "../pilot/storage.mjs";
import { scoutFacts } from "./topic-insights.mjs";

const stamp = value => Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(value)
  ? value.replace(" ","T")+":00+08:00" : value);
const rosterKey = ids => [...ids].sort().join(".");
const bad = () => new Problem(400,"选题来源和当前战绩批次不一致。");
const match = /https:\/\/www\.metatft\.com\/player\/([a-z0-9]+\/[^/?\\\s]+)\?match=([a-z0-9]+_\d+)/i;
const swap = /^下[^\n]{1,45}[，,]上[^\n]{1,45}$/m;

// Keep observations out of the editable JSON. A tab left open overnight may
// still save its own revision without either side replacing the other's data.
export function evidenceFor(rows,doc) {
  if(!rows.length)return;
  const seen=new Set(), samples=[], games=[], notes=new Set();
  const add=(line,manual=false)=>{
    const found=line.match(match);
    if(!found)return false;
    const game=found[2].toUpperCase(), seat=/第\s*([1-8])\s*名/.exec(line)?.[1];
    const keys=[game+"/"+found[1].toLowerCase()];
    if(seat)keys.push(game+"#"+seat);
    if(!manual&&!keys.some(k=>seen.has(k)))games.push(line);
    for(const k of keys)seen.add(k);
    return true;
  };
  doc.proof.split("\n").forEach(line=>add(line,true));
  let change="", first="", detected="", decision="";
  for(const row of rows){
    const {proof,judgement,facts}=JSON.parse(row.evidence);
    const batch=[];
    for(const line of proof.split("\n")){
      if(!line||add(line)||line.startsWith("完整盘名单　"))continue;
      if(swap.test(line)){change ||= line;continue}
      if(line.includes("最早战绩 ")){if(!first||line<first)first=line;continue}
      if(line.includes("首次发现 ")){if(!detected||line<detected)detected=line;continue}
      if(line.startsWith("本批 "))continue;
      if(line.includes("https://")||line.includes("席"))batch.push(line);
      else notes.add(line);
    }
    if(facts?.regions?.length)batch.push("宗师及以上 · "+facts.regions.map(r=>
      r.region+" "+r.playerCount+" 人 / "+r.lobbies+" 桌 / "+r.games+" 席").join("、"));
    if(judgement&&!decision)decision=judgement;
    if(batch.length)samples.push({at:row.stamp,channel:row.channel,proof:batch.join("\n")});
  }
  return {change, samples, matches:games, info:[detected,first,...notes,decision].filter(Boolean).join("\n")};
}

export async function lastRuns(db,edition,build) {
  const {results}=await db.prepare("SELECT r.channel,r.stamp,r.received,COUNT(DISTINCT e.uid) AS total,COALESCE(SUM(e.fresh),0) AS added "+
    "FROM topic_runs r LEFT JOIN topic_evidence e ON e.channel=r.channel AND e.received=r.received "+
    "AND e.uid IN (SELECT uid FROM owner_topics WHERE edition=r.edition AND build=r.build) "+
    "WHERE r.edition=? AND r.build=? GROUP BY r.channel ORDER BY r.received DESC").bind(edition,build).all();
  const checks=await db.prepare("SELECT 'exact' AS channel,max(e.stamp) AS stamp,count(*) AS total,0 AS added "+
    "FROM topic_evidence e JOIN owner_topics t ON t.uid=e.uid WHERE e.channel='exact' AND t.edition=? AND t.build=? "+
    "GROUP BY e.period ORDER BY e.period DESC LIMIT 1").bind(edition,build).first();
  if(checks)results.push(checks);
  return results;
}

// Do not accept an arbitrary inbox export, HTML, action, draft, or ID from a
// machine delivery. Reconstruct the identity from the verified full roster.
function checkScout(raw,config,patch) {
  const {scope,results}=raw;
  if(!Array.isArray(results)||!results.length||results.length>10||raw.build!==patch.build||raw.patch!==patch.label||
    config.edition!==patch.seasonId||config.build!==patch.build||scope?.queue!=="1100"||
    normalizeRank(scope.rank)!==normalizeRank(patch.tierFilter)||String(scope.days)!==String(patch.patchWindowDays)||
    scope.patch!==patch.metaTftPatch.patch||scope.b_patch!==(patch.metaTftPatch.bPatch??""))throw bad();
  const docs=inboxSources({build:raw.build,patch:raw.patch,asOf:raw.asOf,scope,results},config);
  if(docs.length!==results.length)throw bad();
  return docs.map((doc,i)=>{
    const row=results[i], ids=rosterKey(doc.roster);
    if(doc.id!==ids||doc.roster.length<6||row.level!==doc.roster.length||doc.saved!==raw.asOf||
      !(stamp(row.firstSeen)<=stamp(raw.asOf))||!(stamp(row.firstDetected)<=stamp(raw.asOf))||
      !row.stats?.variant||!row.stats?.core||
      !doc.proof.match(match)||!row.examples?.length||row.examples.length>3||
      row.examples.some(e=>!Array.isArray(e.units)||rosterKey(e.units.map(u=>u.id))!==ids||
        e.units.some(u=>config.names[u.id]!==u.name)||!Number.isInteger(e.placement)||e.placement<1||e.placement>8||
        !/^(王者|宗师)/.test(e.rank)||!(stamp(e.at)<=stamp(raw.asOf))||
        e.url?.match(match)?.[0]!==e.url||e.url.match(match)[2]!==e.matchId)||
      (row.kind==="variant"?!doc.target:!!doc.target))throw bad();
    for(const [key,stat] of Object.entries(row.stats)){
      if(!stat)continue;
      const q=new URL(stat.url).searchParams;
      if(!doc.proof.includes(" "+stat.url)||!["variant","original","core"].includes(key)||
        (key!=="core"&&q.get("level")!==String(row.level))||
        ["queue","patch","b_patch","days","rank"].some(k=>q.getAll(k).length!==1||q.get(k)!==scope[k]))throw bad();
    }
    // A roster delta alone does not establish when to drop a unit. Keep it
    // in the evidence until the owner supplies an actionable condition.
    if(row.verdict==="值得试写"&&row.kind==="new"){
      doc.status="试写新阵";
      // The collector names an independent board after its first three core
      // pieces. Only build player-facing copy from confirmed catalog names.
      const units=doc.roster.map(id=>config.names[id]),core=doc.title.split("、");
      if(core.length===3&&new Set(core).size===3&&core.every(name=>units.includes(name))){
        doc.text=row.level+"级保留"+core.join("、")+"，补"+units.filter(n=>!core.includes(n)).join("、")+"。";
      }
    }
    return {...doc,facts:scoutFacts(row)};
  });
}

export function scoutItems(raw,config,patch) {
  try{return checkScout(raw,config,patch)}
  catch{throw bad()}
}

export async function recordBatch(db,config,channel,time,docs,now=Date.now()) {
  const {edition,build}=config, at=stamp(time);
  if(!["scout","trend"].includes(channel)||!Number.isFinite(at)||at>now+300000||docs.length>100)throw bad();
  const old=await db.prepare("SELECT stamp FROM topic_runs WHERE edition=? AND build=? AND channel=?").bind(edition,build,channel).first();
  if(old&&old.stamp>=at)return {duplicate:true};
  const {results}=await db.prepare("SELECT source,json_extract(doc,'$.roster') AS roster,json_extract(doc,'$.target') AS target "+
    "FROM owner_topics WHERE edition=? AND build=?").bind(edition,build).all();
  const sources=new Map(results.map(r=>[r.source,r])), alternate=new Map();
  for(const row of results){
    const key=rosterKey(JSON.parse(row.roster))+"|"+row.target;
    alternate.set(key,alternate.has(key)?null:row.source);
  }
  const entries=docs.filter(doc=>!old||stamp(doc.saved)>old.stamp).map((doc,i)=>{
    const when=stamp(doc.saved);
    if(!Number.isFinite(when)||when>at)throw bad();
    const key=rosterKey(doc.roster), direct=sources.get(doc.id);
    if(direct&&key&&rosterKey(JSON.parse(direct.roster))!==key)throw bad();
    const source=direct?.source||(key&&alternate.get(key+"|"+doc.target))||doc.id;
    const seed=cleanTopic({...doc,proof:"",internal:""},config.names);
    return {source,uid:crypto.randomUUID(),when,updated:now-i,seed,
      evidence:{proof:doc.proof,judgement:doc.internal,facts:doc.facts}};
  });
  // A monotone receipt and both insertions commit together. A losing retry,
  // including an older delivery arriving late, cannot add even a partial batch.
  const token=crypto.randomUUID(), input=JSON.stringify(entries);
  const guard=" EXISTS(SELECT 1 FROM topic_runs WHERE edition=? AND build=? AND channel=? AND token=?)";
  const args=[edition,build,channel,token];
  const [run,added,written]=await db.batch([
    db.prepare("INSERT INTO topic_runs(edition,build,channel,token,stamp,received) VALUES(?,?,?,?,?,?) "+
      "ON CONFLICT(edition,build,channel) DO UPDATE SET token=excluded.token,stamp=excluded.stamp,received=excluded.received "+
      "WHERE excluded.stamp>topic_runs.stamp").bind(...args,at,now),
    db.prepare("INSERT INTO owner_topics(uid,edition,build,source,revision,updated,doc) "+
      "SELECT j.value->>'uid',?,?,j.value->>'source',1,j.value->>'updated',j.value->'seed' FROM json_each(?) j WHERE"+
      guard+" ON CONFLICT(edition,build,source) DO NOTHING").bind(edition,build,input,...args),
    db.prepare("INSERT INTO topic_evidence(uid,channel,stamp,received,fresh,evidence) "+
      "SELECT t.uid,?,j.value->>'when',?,t.uid=(j.value->>'uid'),j.value->'evidence' FROM json_each(?) j "+
      "JOIN owner_topics t ON t.edition=? AND t.build=? AND t.source=(j.value->>'source') WHERE"+
      guard+" ON CONFLICT(uid,channel,stamp) DO NOTHING").bind(channel,now,input,edition,build,...args)
  ]);
  if(!run.meta.changes)return {duplicate:true};
  const count=channel==="trend"?new Set(entries.map(e=>e.source)).size:written.meta.changes;
  return {added:added.meta.changes,updated:count-added.meta.changes};
}

export async function acceptScout(db,config,patch,report,now=Date.now()){
  const docs=scoutItems(report,config,patch);
  return recordBatch(db,config,"scout",report.asOf,docs,now);
}
