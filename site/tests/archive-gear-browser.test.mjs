import assert from "node:assert/strict";
import test from "node:test";
import { archiveView, sortedArchive } from "../domain/archive-layout.ts";
import { gearBoardMatches } from "../domain/gear-board-browser.ts";
import { guideNavigationHref } from "../domain/guide-navigation.ts";
import { parseGuideFilters } from "../domain/guide-reading.ts";

test("全部攻略保留排版、排序、筛选及展开中的棋盘，隔离数据对照和梯队参数", () => {
  const view = {layout:"compact", order:"winRate", peek:"ionic-jinx-8", stage:"j-stage9"};
  const params = {sort:"category", cost:"4", q:"金克丝", ...view};
  const url = new URL(guideNavigationHref("/", params), "https://example.org");
  const parsed = parseGuideFilters(Object.fromEntries(url.searchParams));
  assert.deepEqual(archiveView(parsed), view);
  assert.equal(parsed.cost, "4");
  assert.equal(parsed.q, "金克丝");
  assert.deepEqual(archiveView(parseGuideFilters({...params,sort:"mean"})), {});
  assert.deepEqual(archiveView(parseGuideFilters({...params,view:"tier-wall"})), {});
  assert.deepEqual(archiveView({layout:"compact",order:"__proto__",peek:"<x>",stage:"j-stage9"}), {layout:"compact"});
});

test("均名从低到高，胜率从高到低，不把空值排到前面", () => {
  const rows = [{}, {mean:4,winRate:0}, {mean:4.1,winRate:.3}];
  assert.deepEqual(sortedArchive(rows,"mean",r=>r), [rows[1],rows[2],rows[0]]);
  assert.deepEqual(sortedArchive(rows,"winRate",r=>r), [rows[2],rows[1],rows[0]]);
});

test("装备实戴与适配分开，按同棋子过滤，保留费用和剔除条件", () => {
  const units = new Map([["a",{cost:2}],["b",{cost:4}],["c",{cost:7}]]);
  const board = (...ids) => ({pieces:ids.map((unitId,i)=>({unitId,items:i?[]:["gear"]}))});
  const [a,b,c]=[board("a","b"),board("b"),board("b","c")];
  const select=(view,opts={})=>gearBoardMatches([a,b,c],units,{item:"gear",...opts},view,["b"]);
  assert.deepEqual(select({unit:"b"}).map(m=>m.board),[b]);
  assert.deepEqual(select({related:true}).map(m=>[m.board,m.worn]),[[b,true],[a,false]]);
  const together = gearBoardMatches([a], units, {item:"gear"}, {related:true}, ["a","b"]);
  assert.deepEqual(together[0].users, ["a"]);
  assert.deepEqual(select({}, {lowCosts:true}).map(m=>m.board),[a]);
  assert.deepEqual(select({}, {exclude:"b"}),[]);
  assert.deepEqual(select({unit:"b"},{includeSeven:true}).map(m=>m.board),[b,c]);
});
