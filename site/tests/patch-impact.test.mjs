import assert from "node:assert/strict";
import test from "node:test";
import { decline, direction, scoreSnapshot } from "../scripts/research_history.mjs";
import { day, hour, patchComparisons } from "../domain/patch-impact.ts";

const patch = { seasonId: "s19-live", label: "19.2b", build: "new", queue: "1100",
  effectiveAt: "2026-12-18T19:00:00Z", tierFilter: ["CHALLENGER", "MASTER", "DIAMOND", "GRANDMASTER"] };
const stamp = hours => new Date(Date.parse(patch.effectiveAt) + hours * hour).toISOString();
const rank = patch.tierFilter.join(",");
function history() {
  const batches = [-3, 4, 25, 26, 74, 130].map(h => ({
    id: String(h), capturedAt: stamp(h), effectiveAt: stamp(h < 0 ? -48 : 0),
    build: h < 0 ? "old" : "new", patch: h < 0 ? "19.2" : patch.label,
    windowDays: 1, windowStart: null, windowEnd: null, rank, model: 431, totalFinishes: 1000,
    statsUrl: "https://example.test/?days=1&queue=1100&rank=" + rank,
  }));
  const points = batches.map(({id}) => ({batchId:id, games: 100, mean: 4.2, topFourRate: 0.5, winRate: 0.1, clusterId: 12}));
  return { version: 1, seasonId: "s19-live-19.1", queue: "RANKED", scope: "international", batches,
    series: [{sectionId:"guide", name:"测试", points}] };
}
test("改动前后各取一批完整单日，24 小时内的跨补丁样本和重叠窗口不相加", () => {
  const input = history();
  input.batches.reverse();
  const [{before,first,third,latest}] = patchComparisons(input, patch);
  assert.deepEqual([before, first, third, latest].map(p => p.batchId), ["-3","25","74","130"]);
  assert.equal(first.games, 100);
  assert.equal(first.pick, 0.1);
  input.series[0].points.find(p => p.batchId === "74").games = 99;
  assert.equal(patchComparisons(input, patch)[0].third, undefined);
});
test("不跨赛季、模型、队列、分段、错绑及假单日回填", () => {
  for (const change of [
    h => h.seasonId = "s19-pbe", h => h.queue = "PBE", h => h.batches[0].model--,
    h => h.batches[0].rank = "MASTER",
    h => h.batches[0].statsUrl = h.batches[0].statsUrl.replace(rank, "MASTER"),
    h => h.batches[0].statsUrl = h.batches[0].statsUrl.replace("1100","1090"),
    h => h.batches[0].windowStart = "bad-date",
    h => h.batches[0].windowStart = new Date(Date.parse(stamp(-3))-day+hour).toISOString(),
    h => h.series[0].points[3].clusterId++, h => h.series[0].points.at(-1).mean = null,
    h => h.series[0].points[2].games = 99, h => h.batches.splice(2,2),
  ]) {
    const h = history();
    change(h);
    assert.deepEqual(patchComparisons(h, patch), [], String(change));
  }
});

test("攻略波动要同一分组连跌两日，窗口不重叠，单独下滑不算", () => {
  const h = history(), series = h.series[0];
  const batches = [25, 49, 73].map(n => ({id:String(n),capturedAt:stamp(n)}));
  series.points = batches.map((b,i) => ({...series.points[0],batchId:b.id,games:500,
    mean:i?4.42:4.2,topFourRate:i ? .46 : .5}));
  const review = () => decline(series,batches,{clusterId:12});
  assert.equal(review().length,3);
  series.points[1].games--;
  assert.equal(review(),undefined);
  series.points[1].games++;
  series.points[1].topFourRate = .49;
  assert.equal(review(),undefined);
  series.points[1].topFourRate = .46;
  batches[1].capturedAt = stamp(48);
  assert.equal(review(),undefined);
  batches[1].capturedAt = stamp(49);
  series.points[1].clusterId++;
  assert.equal(review(),undefined);
  const move = {before:{mean:4.4},latest:{mean:4.2}};
  assert.equal(direction(move,"nerf"),"与预期相反");
  assert.equal(direction(move,"buff"),"方向一致");
  assert.equal(direction(move,undefined),"未判定");
});

test("推荐回看冻结当时绑定，不拿回填分组、重复绑定和作出判断前的成绩计分", () => {
  const h = history();
  h.series[0].teamId = "original";
  const list = {reviewedAt:stamp(1),build:patch.build,seasonId:patch.seasonId,entries:[
    {sectionId:"guide",teamId:"original",status:"recommended"},
    {sectionId:"guide",teamId:"other",status:"conditional"},
    {sectionId:"new",teamId:"unknown",status:"conditional"},
  ]};
  const fam = {seasonId:patch.seasonId,patch:patch.label,build:patch.build,updatedAt:stamp(1),
    statsUrl:h.batches[0].statsUrl,queue:h.queue,days:1,model:431,rows:[
      {name:"方案",sectionId:"guide",clusterId:12,teamId:"original",sharedTeamIds:["other"]},
    ]};
  const score = () => scoreSnapshot(h,patch,list,fam,stamp(2));
  assert.deepEqual(score().scored.map(x=>[x.d1.batchId,x.d3.batchId]),[["26","74"]]);
  assert.deepEqual(score().exclusions.map(x=>x.reason),["分组重复","无独立同口径分组"]);
  fam.isolatedBindings = [{clusterId:12}];
  assert.equal(score().scored.length,0);
  fam.isolatedBindings = [];
  fam.rows[0].clusterId = 15;
  assert.equal(score().scored.length,0);
  fam.updatedAt = stamp(3);
  assert.equal(score(),undefined);
});
