import assert from "node:assert/strict";
import { test } from "node:test";
import { inboxSources, readInboxFile } from "../domain/owner-inbox-sources.ts";
import { supplementTopic } from "../domain/owner-topics.ts";

const edition = "s88-live", build = "77", patch = "88.2a", saved = "2026-01-05T12:00:00Z";
const config = { edition, build, names: {
  one: "甲", two: "乙", "akali-kda": "阿卡丽 · K/DA", "akali-true-damage": "阿卡丽 · 真实伤害",
} };
const link = "https://www.metatft.com/player/test/Example-TEST?match=TEST_42";
const explorer = "https://www.metatft.com/explorer?patch=88.2&b_patch=a&set=TFTSet88";
const original = "https://tftnotes.com/guides/example?team=demo&rum_ignore=1";
const entry = {
  id: "follow.one.akali-kda.one.two", title: "换卡", status: "补充变阵", saved, text: "成型后再换。", internal: "待复核",
  proof: "2 级样板　甲、阿卡丽\n原攻略 " + original + "\n最早战绩 01/02 " + link,
};
const backup = row => ({ key: "tft-insights-" + edition + "-" + build, entries: [row] });
const variant = { games: 51, mean: 1.23, url: explorer + "&tab=comps&level=2" };
const core = { games: 1500, mean: 4.28, url: explorer + "&tab=units" };
const study = {
  id: "one.two", kind: "new", name: "新打法", level: 2, roster: ["甲", "乙"],
  firstSeen: "2026-01-02 03:45", firstDetected: "2026-01-04 12:00", guideUrl: original,
  examples: [{ url: link, at: saved, pid: "private", lobby: ["private"] }],
};
const discoveries = (...results) => ({ build, patch, asOf: "2026-01-05 20:00", results });

test("备份保留原稿，按样板人口拆开新旧盘，用明确的形态 ID 消歧", () => {
  const json=JSON.stringify(backup({ ...entry, raw: "private", pid: "private", publish: true }));
  const html='<script type="application/json" id="records">'+json+'</script><script>throw Error()</script>';
  const [item] = inboxSources(readInboxFile(html), config);
  assert.deepEqual(readInboxFile("\ufeff"+json),readInboxFile(html));
  assert.throws(()=>readInboxFile("<html></html>"),/早报/);
  assert.deepEqual(item, { ...entry, roster: ["one", "akali-kda"], target: "/guides/example?team=demo" });
  const newer = { ...item, title:"不覆盖", status:"搁置",text:"新稿。", proof:item.proof+"\n复核",internal:"补查" };
  const next=supplementTopic({doc:item},newer);
  assert.deepEqual(next,{...item,proof:newer.proof,internal:"待复核\n补查"});
  assert.deepEqual(supplementTopic({doc:next},newer),next);
  assert.throws(()=>supplementTopic({doc:item},{...newer,id:"other"}),/同一条/);
  for (const row of [
    { ...entry, id: "unknown" },
    { ...entry, id: "wrong.akali-kda" },
    { ...entry, proof: "宽核心 甲、乙\n" + link },
    { ...entry, level: 3 },
    { ...entry, roster: ["one", "one"] },
    { ...entry, roster: ["akali-kda", "akali-true-damage"] },
    { ...entry, roster: ["one", "constructor"] },
  ]) assert.deepEqual(inboxSources(backup(row), config)[0].roster, []);
});

test("研究记录先收手稿，再补未写稿的库外选题，区分完整盘和宽核心", () => {
  const other = { ...study, rosterIds: ["one", "two"], tiers: [{ label: "大师以上", variant, core }],
    into:["乙"],out:["丙"],traitChanges:[{name:"羁绊",before:2,after:3}],
    examples:[{...study.examples[0],name:"样例",rank:"王者",placement:4}],
    detectionScope: "高分玩家宽核心", playerEvidence: { games: 32, exactGames: 4, pid: "private" } };
  const input = { edition, build, patch, asOf: saved, suggestions: [entry], people: ["private"],
    studies: [{ ...study, id: entry.id }, other, { kind: "known" }, other] };
  const [draft, item, extra] = inboxSources(input, config);
  assert.equal(extra, undefined);
  assert.deepEqual(draft, inboxSources(backup(entry), config)[0]);
  assert.equal(item.text, "");
  assert.equal(item.status, "继续观察");
  assert.match(item.proof, /完整盘 51 场 https/);
  assert.match(item.proof, /宽核心 1.5K 场 · 均名 4.28/);
  assert.match(item.proof, /高分玩家样本 · 宽核心 32 席 · 完整盘 4 席/);
  assert.match(item.proof,/下丙，上乙\n天然羁绊 · 羁绊 2 → 3/);
  assert.match(item.proof,/样例 王者 第4名/);
  assert.match(item.proof, /首次发现 2026-01-04 12:00/);
  assert.ok(item.proof.includes(link));
  assert.doesNotMatch(JSON.stringify(item), /private|pid|1\.23/);
});

test("公开发现跨来源复用编号，去重，拒绝非公开证据和外站跳转", () => {
  const result = { ...study, stats: { variant, core }, guideUrl: "https://invalid.test/guides/x?team=y",
    source: explorer + "&pid=private", examples: [
      { url: "https://www.metatft.com.invalid.test/explorer" }, { url: "https://www.metatft.com/player/test/Example-TEST" },
      { url: "https://api-hc.metatft.com/private" },
    ] };
  const [item, extra] = inboxSources(discoveries(result, result), config);
  assert.equal(extra, undefined);
  assert.equal(item.id, study.id);
  const [unknown] = inboxSources(discoveries({...result,firstDetected:undefined}),config);
  assert.doesNotMatch(unknown.proof,/首次发现/);
  assert.match(unknown.proof,/最早战绩/);
  assert.equal(item.saved, "2026-01-05 20:00");
  assert.deepEqual(item.roster, ["one", "two"]);
  assert.equal(item.target, "");
  assert.ok(item.proof.includes(variant.url));
  assert.doesNotMatch(item.proof, /invalid\.test|private|player\//);
  const [mixed] = inboxSources(discoveries({ ...study, stats: { variant: core, core: variant } }), config);
  assert.doesNotMatch(mixed.proof, /51 场|1\.5K 场/);
  assert.throws(() => inboxSources(discoveries({ ...result, stats: {} }), config), /MetaTFT/);
  assert.throws(() => inboxSources(discoveries({ ...result, stats: {}, source: explorer.replace("Set88", "Set89") }), config), /MetaTFT/);
});

test("趋势从同构建同口径最近有线索的批次取值，保留首次时间，不把主 C 当完整盘", () => {
  const batch = { id: "a", model: 8, patch, build, capturedAt: saved, windowDays: 1, rank: "CHALLENGER" };
  const event = { batchId: "a", name: "观察项", clusterId: "9", kind: "change", carryIds: ["one"], games: 180, mean: 4,
    sectionId: "example", teamId: "demo" };
  const archive = { seasonId: edition + "-88.1.0", version: 1, queue: "RANKED", scope: "international", build: "old",
    sourceUrl: "https://www.metatft.com/comps", batches: [
      { ...batch, id: "b", capturedAt: "2026-01-03T12:00:00Z" }, batch,
      { ...batch, id: "c", capturedAt: "2026-01-06T12:00:00Z" }, { ...batch, id: "d", build: "old" },
    ], discoveries: [{ ...event, batchId: "b", games: 154 }, event, event, { ...event, batchId: "d", clusterId: "10" }] };
  const [item, extra] = inboxSources(archive, config);
  assert.equal(extra, undefined);
  assert.deepEqual(item.roster, []);
  assert.equal(item.target, "/guides/example?team=demo");
  assert.equal(item.saved, saved);
  assert.match(item.proof, /首次发现 2026-01-03/);
  const older = {...archive,batches:[...archive.batches,{...batch,id:"prior",capturedAt:"2025-12-23T12:00:00Z"}],
    discoveries:[...archive.discoveries,{...event,batchId:"prior"}]};
  assert.match(inboxSources(older,config)[0].proof,/首次发现 2025-12-23/);
  assert.match(item.proof, /180 场/);
  assert.ok(item.proof.includes(archive.sourceUrl));
  assert.throws(() => inboxSources(archive, { ...config, build: "other" }), /构建/);
  assert.throws(() => inboxSources({ ...archive, seasonId: "s88-pbe" }, config), /赛季/);
});

test("来源、版本、时间和选题字段异常均给出中文错误", () => {
  for (const input of [null, [], {}, { key: "old", entries: [] }, { ...discoveries(), build: "old" },
    { ...discoveries(), patch: "89.2" }, { ...discoveries(), results: [null] },
    { edition: "s88-pbe", build, patch, studies: [] }]) {
    assert.throws(() => inboxSources(input, config), /格式|构建|赛季/);
  }
  for (const invalid of [{ id: "x\n" }, { id: "x".repeat(513) }, { title: "甲".repeat(97) }, { status: "直接发布" },
    { saved: "2026-02-30" }, { proof: "x".repeat(12001) }, { text: "x".repeat(4001) }, { internal: {} }]) {
    assert.throws(() => inboxSources(backup({ ...entry, ...invalid }), config), /[\u4e00-\u9fff]/);
  }
});
