import assert from "node:assert/strict";
import test from "node:test";
import { start } from "../pilot/runtime.mjs";
import { topics, saveTopic } from "./inbox.mjs";
import { refreshTopics } from "./topic-refresh.mjs";
import { latestMatch } from "./topic-match.mjs";
import { acceptScout, lastRuns, recordBatch, scoutItems } from "./topic-sync.mjs";

const ids=[..."abcdef"], rank="CHALLENGER,DIAMOND,GRANDMASTER,MASTER";
const patch={build:"77",seasonId:"s88-live",queue:"1100",label:"88.2b",metaTftPatch:{patch:"88.2",bPatch:"b"},
  tierFilter:rank.split(","),patchWindowDays:30};
const names=Object.fromEntries([..."abcdefgh"].map((id,i)=>[id,"甲乙丙丁戊己庚辛"[i]]));
const config={edition:patch.seasonId,build:patch.build,names}, {edition,build}=config;
const scope={queue:"1100",patch:"88.2",b_patch:"b",days:"30",rank};
const report=(day="21",match="KR_123")=>{
  const time="2026-12-"+day+" 08:30";
  const sample=(exact)=>({games:exact?14:400,mean:3.6,
    url:"https://www.metatft.com/explorer?"+new URLSearchParams(scope)+"&tab="+(exact?"comps&level=6":"units")});
  return {build,patch:patch.label,scope:{...scope},asOf:time,results:[{
    kind:"variant",id:ids.join("."),name:"新变阵",level:6,roster:ids.map(i=>names[i]),change:"下庚，上己",
    firstDetected:time,firstSeen:time,guideUrl:"https://tftnotes.com/guides/variant?team=test",
    verdict:"值得试写",stats:{variant:sample(true),original:sample(true),core:sample(false)},
    examples:[{matchId:match,url:"https://www.metatft.com/player/kr/Test-KR1?match="+match,at:time,
      name:"测试",rank:"王者",placement:2,units:ids.map(id=>({id,name:names[id]}))}]
  }]};
};
const day=86400000, now=Date.parse("2026-12-22T11:00:00+08:00");
async function open(t){
  const {db,mf}=await start({ui:false,sockets:false});
  t.after(()=>mf.dispose());
  return db;
}

test("only verified same-cohort rosters enter the inbox and small samples keep counts only",()=>{
  const [doc]=scoutItems(report(),config,patch);
  assert.equal(doc.status,"继续观察");
  assert.equal(doc.text,"");
  assert.match(doc.proof,/下庚，上己/);
  assert.equal(doc.target,"/guides/variant?team=test");
  assert.match(doc.proof,/完整盘 14 场 https:/);
  assert.match(doc.proof,/宽核心 400 场 · 均名 3.60/);
  const solo=report();
  Object.assign(solo.results[0],{kind:"new",name:"甲、丙、己",guideUrl:"",change:""});
  const independent=scoutItems(solo,config,patch)[0];
  assert.equal(independent.status,"试写新阵");
  assert.equal(independent.text,"6级保留甲、丙、己，补乙、丁、戊。");
  for(const change of [
    r=>r.build="old",r=>r.scope.rank="MASTER",r=>r.scope.queue="1090",r=>r.scope.days="7",
    r=>r.results[0].stats.variant.url=r.results[0].stats.variant.url.replace("days=30","days=7"),
    r=>r.results[0].examples[0].matchId="KR_345",r=>r.results[0].examples[0].units.pop(),
    r=>r.results[0].examples[0].rank="钻石",r=>r.results[0].guideUrl="",r=>r.results[0].firstSeen="2027-01-01",
    r=>r.results[0].id="manual.1",r=>r.results[0].level=8,r=>r.results.push(r.results[0])
  ]){
    const input=report();change(input);
    assert.throws(()=>scoutItems(input,config,patch),e=>e.status===400);
  }
});

test("concurrent deliveries seed once, later games append without touching an open editor, drafts or releases",async t=>{
  const db=await open(t);
  const send=(r,at=now)=>acceptScout(db,config,patch,r,at);
  const attempts=await Promise.all([send(report()),send(report())]);
  assert.equal(attempts.filter(r=>r.added===1).length,1);
  const first=await topics(db,edition);
  assert.equal(first.length,1);assert.equal(first[0].signal,"新发现");
  const {uid}=first[0], saved=await topics(db,edition,uid);
  assert.equal(saved.auto.change,"下庚，上己");
  const edited={...saved.doc,title:"保留改名",text:"",proof:"手写证据",internal:"私密备注",status:"搁置",target:"/guides/other"};
  await saveTopic(db,config,{build,uid,revision:saved.revision,doc:edited});
  const tab=await topics(db,edition,uid);
  assert.deepEqual(await send(report("22","KR_456"),now+day),{added:0,updated:1});
  assert.deepEqual((await topics(db,edition,uid)).doc,edited);
  const next={...tab.doc,internal:"仍在修改"};
  await saveTopic(db,config,{build,uid,revision:tab.revision,doc:next});
  await send(report("23","KR_123"),now+day*2);
  assert.deepEqual(await send(report("20"),now+day*2),{duplicate:true});
  const current=await topics(db,edition,uid);
  assert.deepEqual(current.doc,next);
  assert.equal(current.revision,3);
  assert.equal(current.auto.matches.length,2);
  assert.equal(current.auto.samples.length,3);
  assert.match(current.auto.info,/首次发现 2026-12-21/);
  assert.equal((await lastRuns(db,edition,build))[0].added,0);
  assert.equal((await topics(db,edition)).length,1);
  assert.equal(await db.prepare("SELECT count(*) FROM feed").first("count(*)"),0);
  assert.equal(current.board,null);
});

test("alias resolution needs an unambiguous roster and target, preserves earlier hand-entered matches",async t=>{
  const db=await open(t);
  const [doc]=scoutItems(report(),config,patch);
  const {uid}=await saveTopic(db,config,{build,doc:{...doc,id:"players.archive",roster:ids.toReversed()}});
  await saveTopic(db,config,{build,doc:{...doc,id:"unrelated",target:"/guides/elsewhere"}});
  assert.deepEqual(await acceptScout(db,config,patch,report(),now),{added:0,updated:1});
  assert.deepEqual((await topics(db,edition,uid)).auto.matches,[]);
  assert.equal((await topics(db,edition)).filter(t=>t.observed).length,1);
  await saveTopic(db,config,{build,doc:{...doc,id:"duplicate"}});
  assert.deepEqual(await acceptScout(db,config,patch,report("22"),now+1),{added:1,updated:0});
  const fresh={...doc,id:"other",roster:[..."abcdeg"],target:"",status:"继续观察",saved:report("23").asOf};
  assert.deepEqual(await recordBatch(db,config,"scout",report("23").asOf,[fresh],now+day),{added:1,updated:0});
});

test("deployed trend cursor catches up missing days, rejects a different build and retries only failed sources",async t=>{
  const db=await open(t);
  const batches=[19,20,21,22].map(i=>({id:String(i),capturedAt:"2026-12-"+i+"T01:00:00Z",build,
    model:2,rank,patch:patch.label,windowDays:1}));
  batches[0].build="76";
  const raw={batches,version:1,queue:"1100",sourceUrl:"https://www.metatft.com/comps",
    seasonId:edition,scope:"international",discoveries:batches.map(b=>({batchId:b.id,kind:"new",clusterId:b.id,
      name:"候选"+b.id,games:288,mean:4.2}))};
  const window={patch,trend:"21",at:batches[2].capturedAt,reviewed:report().asOf};
  raw.discoveries.push({...raw.discoveries[1],batchId:"21",games:333});
  const source=async file=>file==="refresh-window"?window:config;
  let retry=true,calls=0;
  const get=async url=>{
    calls++;assert.ok(url.startsWith("https://raw.githubusercontent.com/"));
    if(url.endsWith("/comp-trends.json"))return retry?new Response("",{status:503}):Response.json(raw);
    return Response.json(report());
  };
  await assert.rejects(refreshTopics(db,source,get,now));
  assert.equal((await topics(db,edition)).length,1);
  retry=false;
  await refreshTopics(db,source,get,now+1);
  await refreshTopics(db,source,get,now+2);
  assert.equal(calls,3);
  assert.deepEqual((await topics(db,edition)).map(t=>t.source).sort(),[ids.join("."),"trend.2.20.new","trend.2.21.new"]);
  const [seen]=(await topics(db,edition)).filter(t=>t.source==="trend.2.20.new");
  assert.equal(seen.signal,"新发现");
  const history=(await topics(db,edition,seen.uid)).auto.samples;
  assert.equal(history.length,2);assert.match(history[0].proof,/333 场/);
  assert.equal((await lastRuns(db,edition,build)).find(r=>r.channel==="trend").total,2);
  window.trend="22";window.at=batches[3].capturedAt;
  await refreshTopics(db,source,get,now+3);
  assert.equal((await topics(db,edition)).length,4);
  assert.equal((await lastRuns(db,edition,build)).find(r=>r.channel==="trend").total,1);
});

test("off-list exact checks are bounded by the day, skip shelved topics, and never turn outages into zero games",async t=>{
  const db=await open(t);
  const [doc]=scoutItems(report(),config,patch);
  const {uid}=await saveTopic(db,config,{build,doc:{...doc,internal:"keep this private"}});
  // The owner opened the topic before this simulated daily tick.
  await db.prepare("UPDATE owner_topics SET updated=? WHERE uid=?").bind(now-1,uid).run();
  await saveTopic(db,config,{build,doc:{...doc,id:"skip",status:"搁置"}});
  const window={patch,daily:"2026-12-22"};
  const source=async file=>file==="refresh-window"?window:{patch,ids:Object.fromEntries(ids.map(i=>[i,i]))};
  let requests=0;
  const get=async url=>{
    if(url.includes("/recent_matches?"))return new Response(null,{status:503});
    const q=new URL(url).searchParams;
    assert.equal(q.get("level"),"6");assert.equal(q.get("rank"),rank);
    assert.equal(q.getAll("unit_unique").length,6);
    assert.ok(!url.includes("private"));
    if(++requests===1)return new Response(null,{status:502});
    return Response.json({data:[{units_traits:"a&b&c&d&e&f|",placement_count:[5,1,0,0,2,1,1,0]}]});
  };
  await assert.rejects(refreshTopics(db,source,get,now));
  await refreshTopics(db,source,get,now+1000);
  assert.equal(requests,1);
  assert.ok(!(await topics(db,edition,uid)).auto);
  await refreshTopics(db,source,get,now+1800001);
  await refreshTopics(db,source,get,now+3600002);
  assert.equal(requests,2);
  const row=await topics(db,edition,uid);
  assert.equal(row.revision,1);
  assert.equal(row.signal,"补战绩");
  assert.match(row.auto.samples[0].proof,/6 级完整盘 · 10 场 https:/);
  window.daily="2026-12-23";
  await refreshTopics(db,source,get,now+day);
  assert.equal(requests,3);
  assert.equal((await topics(db,edition,uid)).auto.samples.length,2);
  assert.equal((await lastRuns(db,edition,build)).find(r=>r.channel==="exact").total,1);
});

test("off-list player links require the current rank, public profile, eight placements, exact units and stars",async()=>{
  const query={params:new URLSearchParams({...scope,level:"6"}).toString(),fixed:ids};
  const current={set:"TFTSet88",queue:1100,patch:"88.2",b_patch_version:"b",server:"KR",level:6,
    __time:now-1000,match_id:"KR_999",placement:6,summoner_rating:"CHALLENGER I 880 LP",riot_id:"示例#KR1",
    unit_tier_numitems:ids.map(i=>i+"_2_3")};
  const player={summoner:{is_profile_hidden:false},matches:[{riot_match_id:current.match_id,queue_id:1100,
    match_timestamp:current.__time,placement:6,summary:{player_rating:current.summoner_rating}}]};
  const participants=Array.from({length:8},(_,i)=>({placement:i+1}));
  Object.assign(participants[5],{level:6,riotIdGameName:"示例",riotIdTagline:"KR1",units:ids.map(id=>({character_id:id,tier:2}))});
  const game={metadata:{match_id:current.match_id},info:{queue_id:1100,tft_set_core_name:"TFTSet88",participants}};
  const get=async url=>{
    const parsed=new URL(url);
    if(parsed.hostname==="api.metatft.com")return Response.json(player);
    if(parsed.hostname==="matches3.metatft.com")return Response.json(game);
    assert.equal(parsed.searchParams.get("rank"),"CHALLENGER,GRANDMASTER");
    return Response.json({data:[{...current,placement:1,match_id:"KR_888",__time:now-5000},current]});
  };
  const link=await latestMatch(query,get,now,[]);
  assert.match(link,/王者 880 LP 第6名 .*metatft\.com\/player\/kr\/.*\?match=KR_999$/);
  assert.equal(await latestMatch(query,get,now,["KR_999","KR_888"]),"");
  assert.equal(await latestMatch(query,get,now+2*day,[]),"");
  player.summoner.is_profile_hidden=true;
  assert.equal(await latestMatch(query,get,now,[]),"");
  player.summoner.is_profile_hidden=false;
  participants[5].units[0].tier=1;
  assert.equal(await latestMatch(query,get,now,[]),"");
  participants[5].units[0].tier=2;
  participants.pop();
  assert.equal(await latestMatch(query,get,now,[]),"");
});
