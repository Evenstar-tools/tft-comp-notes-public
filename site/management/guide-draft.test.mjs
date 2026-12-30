import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, rmdir, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkedGuideDraft, guideDraftSheet } from "../domain/guide-draft.ts";
import { boardsForBuild } from "./catalog.mjs";
import { evidenceQuery, offlineReview } from "./guide-draft-evidence.mjs";
import sample from "./guide-draft.example.json" with {type:"json"};
import { createGuideDraft, guideSources } from "./guide-draft.mjs";
import { draftPreview } from "./guide-draft-preview.mjs";
import { planCreatedSample } from "./created-sample.mjs";
import { season } from "./guide-draft-source.mjs";
import roster from "./guide-roster.example.json" with { type: "json" };
import newBoard from "./guide-draft.vayne.example.json" with { type: "json" };

const catalog=await boardsForBuild();
const {rules,meta}=catalog;
const draft=await createGuideDraft(sample,{catalog,get:()=>assert.fail("offline must not fetch")});
const ctx=evidenceQuery(draft.pieces,rules,meta);
const path=fileURLToPath(new URL("./guide-draft.mjs",import.meta.url));
const cli=(args,input)=>spawnSync(process.execPath,["--experimental-strip-types",path,...args],{encoding:"utf8",input});
const counts=[10,20,30,10,10,10,5,5];
const day="2026-12-29";

function fixture() {
  const full={conditions:{kind:"full",population:ctx.level},population:ctx.level,roster:ctx.ids,
    observedOn:day,url:ctx.links.fixed,games:100,placementCounts:counts};
  const core={conditions:{kind:"core"},systemSample:true,totalFinishes:10000,
    observedOn:day,url:ctx.links.total,games:999};
  const batch={build:ctx.patch.build,patch:"Ranked "+ctx.patch.label,edition:ctx.patch.seasonId+"-"+ctx.patch.metaTftPatch.patch,
    queue:"RANKED",date:day,fullUpdatedAt:day+"T00:00:10Z",records:[full,core]};
  return {full,core,batch};
}

test("CLI emits importable UTF-8 JSON, resolves current aliases and refuses overwrite",async t=>{
  assert.deepEqual(checkedGuideDraft(draft,rules),draft);
  assert.equal(draft.pieces[2].unitId,"swain");
  assert.deepEqual(draft.pieces.find(p=>p.unitId==="kayle").items,
    ["TFT_Item_GuinsoosRageblade","TFT_Item_JeweledGauntlet","TFT_Item_PowerGauntlet"]);
  assert.deepEqual(draft.pieces.map(p=>p.position),sample.pieces.map(p=>p.position));
  const dir=await mkdtemp(join(tmpdir(),"tft-guide-draft-")),out=join(dir,"草稿.json");
  t.after(async()=>{await unlink(out).catch(()=>{});await rmdir(dir);});
  const args=["-","--out",out];
  const run=cli(args,"\uFEFF"+JSON.stringify(sample));
  assert.equal(run.status,0,run.stderr);
  assert.equal(run.stdout,"");
  assert.deepEqual(JSON.parse(await readFile(out,"utf8")),draft);
  const refused=cli(args,JSON.stringify({...sample,title:"其他标题"}));
  assert.equal(refused.status,2);
  assert.match(refused.stderr,/已存在/);
  assert.deepEqual(JSON.parse(await readFile(out,"utf8")),draft);
});

test("research accepts roster-only input and keeps per-unit gear separate from fixed-board evidence",async()=>{
  const x=await createGuideDraft(sample.pieces.map(p=>p.unitId),{catalog,research:true});
  assert.equal(x.schema,undefined);
  assert.equal(x.units.find(u=>u.unitId==="kayle").name,"凯尔");
  assert.match(x.equipment.scope,/跨阵容/);
  assert.deepEqual(x.review,draft.review);
  assert.ok(x.references.every(b=>b.href.includes("rum_ignore=1")));
  assert.equal(new URL(x.links.fixed).searchParams.get("level"),"9");
  assert.deepEqual(new URL(x.links.total).searchParams.getAll("unit"),[]);
  const changed=await createGuideDraft({...draft,notes:"",review:{games:99999999}},{catalog});
  assert.equal(changed.review.games,draft.review.games);
  assert.match(changed.review.warnings.join(""),/本盘说明/);
});

test("a new roster can consult an authored opener without borrowing the example's results",async()=>{
  const first=await createGuideDraft(roster,{catalog,research:true});
  assert.deepEqual(first.transitionSources,[]);
  const x=await createGuideDraft(roster,{catalog,research:true,carry:"薇恩"});
  const actual=await createGuideDraft(newBoard,{catalog});
  assert.deepEqual(actual.pieces.map(p=>p.unitId).sort(),x.units.map(u=>u.unitId));
  assert.deepEqual(first.review,x.review);
  assert.deepEqual(actual.review,x.review);
  assert.ok(x.units.find(u=>u.unitId==="vayne").unlock);
  const source=x.transitionSources.find(s=>s.href.includes("/guides/juggernaut-trickshot-vayne?team=lv8&"));
  assert.ok(source?.href.endsWith("&rum_ignore=1"));
  assert.deepEqual(source.sourceOnly,["扎克"]);
  assert.deepEqual(source.draftOnly,["蔚"]);
  assert.match(source.opening,/过渡/);
  assert.ok(!("mean" in source || "games" in source || "review" in source));
  await assert.rejects(createGuideDraft(roster,{catalog,research:true,carry:"凯尔",online:true,
    get:()=>assert.fail("invalid target must not query")}),/主 C 必须在/);
  assert.throws(()=>checkedGuideDraft(x,rules),/草稿/);

  const q=evidenceQuery(actual.pieces,rules,meta);
  const without=id=>q.ids.filter(v=>v!==id);
  const base={carries:["vayne"],opening:"先带装备过渡。",roster:without("vi")};
  const nearby=[
    {...base,name:"同级",roster:[...base.roster,"zac"]},
    {...base,name:"更高",roster:[...q.ids,"zac"]},
    {...base,name:"其他主C",carries:["draven"]},
    {...base,name:"不同档位",roster:without("gnar")},
    {...base,name:"无过渡原文",opening:"补前排。"},
    {...base,name:"低级"},
  ];
  assert.deepEqual(guideSources(q,nearby,"vayne").transitionSources.map(s=>s.name),["低级","同级"]);
  assert.deepEqual(guideSources({...q,holders:[["vayne","emblem"]]},nearby,"vayne").transitionSources,[]);
});

test("private preview keeps positions and nonzero rare rates; publishing uses the confirmed board's queue filters",async t=>{
  const dir=await mkdtemp(join(tmpdir(),"tft-preview-"));
  const preview=join(dir,"核对.md"),file=join(dir,"导入.json");
  t.after(async()=>{for (const p of [preview,file]) await unlink(p).catch(()=>{});await rmdir(dir);});
  const input=JSON.stringify(newBoard);
  const run=cli(["-","--out",file,"--preview",preview],input);
  assert.equal(run.status,0,run.stderr);
  const d=JSON.parse(await readFile(file,"utf8"));
  const md=await readFile(preview,"utf8");
  assert.match(md,/D 后排 \| 薇恩 2星/);
  assert.match(md,/D1 薇恩 2星.*鬼索的狂暴之刃/);
  assert.equal(cli(["-","--preview",preview],input).status,2);
  assert.equal(cli(["-","--research","--preview",join(dir,"查数.md")],input).status,2);
  assert.equal(await readFile(preview,"utf8"),md);
  const q=evidenceQuery(d.pieces,rules,meta);
  const trace={links:q.links,playerMatches:[]};
  const rendered=draftPreview({...d,review:{...d.review,playRate:93/2861104,winRate:0}},trace,
    new Map(season.units.map(u=>[u.id,u])),new Map(season.items.map(i=>[i.id,i])));
  assert.match(rendered,/登顶率 0% · 出场率 0\.0033%/);
  const board={build:meta.patch.build,edition:d.edition,catalog:rules};
  const layout=guideDraftSheet(checkedGuideDraft(d,rules));
  assert.equal("review" in layout,false);
  assert.equal(planCreatedSample({action:"draft",board,layout,meta}),null);
  const plan=planCreatedSample({action:"publish",board,layout,meta});
  assert.equal(plan.query.params,q.query.params);
  assert.ok(plan.queued);
  const changed={...layout,pieces:layout.pieces.map(p=>p.unitId==="vi"?{...p,unitId:"zac"}:p)};
  const edited=planCreatedSample({action:"publish",board,layout:changed,meta,active:plan});
  assert.ok(edited.queued);
  assert.notEqual(edited.query.params,plan.query.params);
});

test("rejects ambiguous names, malformed cells, fabricated statistics and extra keys before network access",async()=>{
  let calls=0;
  const options={catalog,online:true,get:()=>{calls++;throw Error();}};
  const piece=(changes)=>({...sample,pieces:[{...sample.pieces[0],...changes},...sample.pieces.slice(1)]});
  for (const [input,message] of [
    [piece({unitId:"阿卡丽"}),/多个匹配/],[piece({unitId:"错误棋子"}),/当前赛季/],
    [piece({items:["错误装备"]}),/当前赛季/],[piece({position:2}),/冲突/],[piece({position:28}),/冲突/],
    [piece({unitId:"swain"}),/尚未上阵/],[{...sample,play:"均名 2.3"},/统计/],
    [{...sample,edition:"s18-live"},/赛季/],[{...sample,autoPublish:true},/字段/],
  ]) await assert.rejects(createGuideDraft(input,options),message);
  assert.equal(calls,0);
});

test("only current exact rosters and the unfiltered denominator of the same batch are comparable",()=>{
  const {batch,core}=fixture();
  const r=offlineReview(ctx,batch);
  assert.equal(r.games,100);
  assert.equal(r.mean,3.65);
  assert.equal(r.top4Rate,0.7);
  assert.equal(r.winRate,0.1);
  assert.equal(r.playRate,0.01);
  assert.equal(r.totalFinishes,10000);
  for (const wrong of [{observedOn:"2026-12-25"},{retainedReason:"stale"},{sourcePeriod:{}},
    {url:ctx.links.total.replace(/days=\d+/,"days=0")},{build:"0"},{totalFinishes:10}]) {
    const {batch,core}=fixture();
    Object.assign(core,wrong);
    const value=offlineReview(ctx,batch);
    assert.equal(value.playRate,null);
    assert.equal(value.totalFinishes,null);
    assert.equal(value.mean,r.mean);
  }
  batch.records.push({...core,totalFinishes:8888});
  assert.equal(offlineReview(ctx,batch).playRate,null);
});

test("do not substitute nearby rosters, cores, historical builds or differently filtered queries",()=>{
  for (const wrong of [{roster:ctx.ids.slice(1)},{population:8},{sourcePeriod:{}},{build:"old"},{queryParts:[]},
    {conditions:{kind:"core",population:9}},{url:ctx.links.fixed+"&trait=other"},{games:99},
    {url:ctx.links.fixed.replace("rank=","old_rank=")},{url:ctx.links.fixed.replace("level=9","level=8")}]) {
    const {batch,full}=fixture();
    Object.assign(full,wrong);
    const value=offlineReview(ctx,batch);
    assert.equal(value.games,null);
    assert.equal(value.mean,null);
    assert.equal(value.players,null);
    assert.ok(value.warnings.length);
  }
  const {batch}=fixture();
  batch.build="old";
  assert.match(offlineReview(ctx,batch).warnings.join(""),/跨版本/);
});

test("fixed-board small sample boundary follows the site's eight-bucket detail rule",()=>{
  for (const games of [0,49,50,99]) {
    const {batch,full}=fixture();
    Object.assign(full,{games,placementCounts:[games,0,0,0,0,0,0,0]});
    const r=offlineReview(ctx,batch);
    assert.equal(r.games,games);
    assert.equal(r.mean,games>=50?1:null);
    assert.equal(r.top4Rate,games>=50?1:null);
    assert.equal(r.winRate,games>=50?1:null);
    assert.equal(r.playRate,games>=50?games/10000:null);
  }
});

test("local high-rank examples must match the active scope, player, seat, level and full roster",()=>{
  const {batch}=fixture();
  batch.records=[];
  const seat={level:ctx.level,placement:1,units:ctx.ids};
  const example={matchId:"KR_1",name:"示例#KR",region:"KR",rank:"王者 100 LP",placement:1,at:day,
    units:ctx.ids.map(id=>({id})),lobby:[seat]};
  const clue={id:ctx.ids.join("."),level:ctx.level,source:ctx.links.high,games:2,playerCount:2,lobbies:2,
    truncated:false,examples:[example],stats:{variant:{url:ctx.links.fixed,games:200,mean:3.5,top4:0.72}}};
  const report={patch:ctx.patch.label,build:ctx.patch.build,scope:Object.fromEntries(ctx.overall),asOf:day,results:[clue]};
  const r=offlineReview(ctx,batch,report);
  assert.equal(r.players.examples[0].name,"示例#KR");
  assert.equal(r.mean,3.5);
  assert.equal(r.top4Rate,0.72);
  assert.equal(r.winRate,null);
  assert.equal(r.playRate,null);
  assert.equal(offlineReview(ctx,batch,{...report,build:"old"}).players,null);
  seat.level--;
  assert.equal(offlineReview(ctx,batch,report).players,null);
});

const ok=data=>({ok:true,status:200,json:async()=>({data})});
test("online GET uses public filters only, isolates denominators and verifies personal ranks and unique seats",async()=>{
  const calls=[];
  const game={__time:Date.now()-10000,set:ctx.set,queue:ctx.patch.queue,patch:ctx.params.get("patch"),
    b_patch_version:ctx.params.get("b_patch"),level:ctx.level,rank:"CHALLENGER",summoner_rating:"GRANDMASTER I 500 LP",
    riot_id:"示例#KR",server:"KR",match_id:"KR_100",placement:7,unit_tier_numitems:ctx.query.fixed.map(x=>x+"_2_0")};
  const get=async(url,opts)=>{
    calls.push({url,opts});
    if (url.includes("exact_units_traits2?")) return ok([
      {units_traits:"other|",placement_count:counts},
      {units_traits:ctx.query.fixed.join("&")+"|",placement_count:counts},
    ]);
    if (url.includes("total?")) return ok([{placement_count:counts.map(n=>n*100)}]);
    return ok([game,game,{...game,match_id:"KR_101",summoner_rating:"MASTER I 100 LP"},
      {...game,match_id:"KR_102",level:8},{...game,match_id:"KR_103",unit_tier_numitems:[]},
      {...game,match_id:"KR_104",patch:"old"},{...game,match_id:"KR_105",__time:0}]);
  };
  const mock={...catalog,meta:{...meta,patch:{...meta.patch,effectiveAt:new Date(Date.now()-60000).toISOString()}}};
  const trace={};
  const {review:r}=await createGuideDraft({...sample,title:"PRIVATE",notes:"SECRET"},{catalog:mock,online:true,get,trace});
  assert.deepEqual(trace.playerMatches,["KR_100"]);
  assert.ok(!JSON.stringify(r).includes("KR_100"));
  assert.equal(calls.length,3);
  for (const {url,opts} of calls) {
    assert.equal(new URL(url).origin,"https://api-hc.metatft.com");
    assert.equal(new URL(url).searchParams.get("permit_filter_adjustment"),"false");
    assert.equal(opts.method??"GET","GET");
    assert.equal(opts.redirect,"manual");
    assert.equal(opts.credentials,"omit");
    assert.doesNotMatch(JSON.stringify({url,opts}),/PRIVATE|SECRET/);
  }
  assert.deepEqual(new URL(calls[1].url).searchParams.getAll("unit_unique"),[]);
  assert.equal(new URL(calls[2].url).searchParams.get("rank"),"CHALLENGER,GRANDMASTER");
  assert.equal(r.games,100);
  assert.equal(r.totalFinishes,10000);
  assert.equal(r.playRate,0.01);
  assert.equal(r.players.games,1);
  assert.equal(r.players.examples[0].rank,"宗师");
  assert.equal(r.players.examples[0].placement,7);
});

test("rate limiting stops reads, and wrong rosters or altered filters cannot masquerade as zero or offline data",async()=>{
  let attempts=0;
  const limited=await createGuideDraft(sample,{catalog,online:true,get:async()=>{
    attempts++; return {ok:false,status:429};
  }});
  assert.equal(attempts,1);
  assert.match(limited.review.warnings.join(""),/限流/);
  for (const invalid of [ok([{units_traits:"other|",placement_count:counts}]),
    {ok:true,json:async()=>({data:[],filter_adjustment:true})},ok([{units_traits:ctx.query.fixed.join("&")+"|",placement_count:[1]}])]) {
    const {review}=await createGuideDraft(sample,{catalog,online:true,get:async url=>url.includes("recent_matches")?ok([]):invalid});
    assert.equal(review.games,null);
    assert.equal(review.players,null);
    assert.match(review.warnings.join(""),/查询失败/);
  }
});
