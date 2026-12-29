import assert from "node:assert/strict";
import test from "node:test";
import { buildCompTrendModel, recentCompRises, dailyTrendTimes, trendGroupChanges, formatTrendMetric, trendScore, selectTrendRows, trendPatchLabel, trendReadings, trendChange } from "../domain/comp-trends.ts";
import { appendCompTrendBatch, importCompTrendObservation } from "../scripts/refresh-comp-trends.mjs";
import { marketFacts } from "../management/market-facts.mjs";
import { validHomeReturn } from "../lib/home-position.ts";

// Fixed samples keep the scope and continuity checks stable as production archives roll forward.
const oldBatches = [
  ["nov21-evening", "2026-11-21T19:57:31.642Z", 294403],
  ["nov22-morning", "2026-11-22T07:55:47.908Z", 525732],
  ["nov22-evening", "2026-11-22T19:53:33.408Z", 848975],
  ["nov23-early", "2026-11-23T03:04:47.927Z", 967308],
  ["nov23-morning", "2026-11-23T09:31:13.852Z", 1098469],
].map(([id, capturedAt, totalFinishes]) => ({ id, capturedAt, totalFinishes, patch: "19.1 Nov-20", build: null, model: 427, windowDays: 3 }));
const hotfix = {
  id: "nov24-hotfix", capturedAt: "2026-11-24T01:07:09.092Z", totalFinishes: 47328,
  patch: "19.1b", build: "6018196", model: 428, windowDays: 3, effectiveAt: "2026-11-23T19:41:35.000Z",
};
const classical = {
  id: "classical-jhin", sectionId: "sample-block-0051", teamId: "00000000-0000-4000-8000-000000000059",
  name: "四古典烬", carryIds: ["jhin"],
  points: [
    { batchId: "nov21-evening", clusterId: "427021", games: 12493, mean: 4.383, topFourRate: 0.519, winRate: 0.135 },
    { batchId: "nov22-morning", clusterId: "427021", games: 23442, mean: 4.294, topFourRate: 0.532, winRate: 0.153 },
    { batchId: "nov22-evening", clusterId: "427021", games: 41824, mean: 4.190, topFourRate: 0.550, winRate: 0.168 },
    { batchId: "nov23-early", clusterId: "427021", games: 48646, mean: 4.179, topFourRate: 0.552, winRate: 0.170 },
    { batchId: "nov23-morning", clusterId: "427021", games: 58140, mean: 4.144, topFourRate: 0.557, winRate: 0.174 },
    { batchId: hotfix.id, clusterId: "428004", games: 1888, mean: 4.032, topFourRate: 0.576, winRate: 0.189 },
  ],
};
const archive = {
  version: 1, seasonId: "s19-pbe", set: "TFTSet19", queue: "PBE", scope: "PBE", source: "MetaTFT",
  sourceUrl: "https://www.metatft.com/pbe-comps", batches: [...oldBatches, hotfix], series: [classical],
  discoveries: [
    { id: "jazz-kayle", batchId: "nov23-morning", clusterId: "427003", name: "爵士天使", kind: "change", reason: "历史攻略关联待复核", status: "待交叉核对" },
    { id: "jhin-miss-fortune", batchId: "nov23-morning", clusterId: "427032", name: "烬、厄运小姐", kind: "new", reason: "尚未关联攻略，核对是否补变阵", status: "待交叉核对" },
  ],
};
const season = { id: archive.seasonId, units: [{ id: "jhin", name: "烬", nameEn: "Jhin", cost: 4, image: "/assets/datatft/jhin-portrait.jpg" }] };
const boards = new Map([[classical.sectionId, new Set([classical.teamId])]]);
const build = (history, edition = season, active) => buildCompTrendModel(history, edition, boards, active);

test("Trend uses comparable daily readings, not cumulative placement or an old binding", () => {
  const batches = oldBatches.slice(0, 3).map(batch => ({
    ...batch, build: "6018196", windowDays: 1, rank: "DIAMOND", familyUpdatedAt: batch.capturedAt,
  }));
  const active = { build: "6018196", tierFilter: ["DIAMOND"], effectiveAt: "2026-11-20T00:00:00Z" };
  const last = batches.at(-1);
  const row = { sectionId: classical.sectionId, teamId: classical.teamId, clusterId: "427021" };
  const families = { ...last, updatedAt: last.familyUpdatedAt, statsUrl: "https://example.org/?rank=DIAMOND", rows: [row] };
  const points = classical.points.slice(0, 3).map((point, i) => ({
    ...point, games: 1000, mean: i === 0 ? 4.5 : 4.4, topFourRate: i === 0 ? 0.5 : 0.52,
  }));
  function rises(samples = points, extra = {}) {
    const history = { ...archive, queue: "RANKED", scope: "international", seasonId: "s19-live",
      batches, series: [{ ...classical, points: samples }] };
    const model = build(history, { ...season, id: history.seasonId }, active);
    return recentCompRises(history, model, { ...families, ...extra });
  }
  const live = { ...season, id: "s19-live" };
  const facts = (samples,extra={}) => marketFacts({
    pub:{season:live,sections:[{id:row.sectionId,title:classical.name,blocks:[],teams:[{id:row.teamId,pieces:[]}]}]}, season:live,
    patch:{...active,label:last.patch,seasonId:live.id},family:{...families,...extra},placement:{},
    history:{...archive,queue:"RANKED",scope:"international",seasonId:live.id,batches,
      series:[{...classical,points:samples}]},
  });
  assert.equal(facts(points).comparisons[0].gain,2);
  assert.equal(facts(points).comparisons[0].growth,0);
  assert.deepEqual(facts(points,{isolatedBindings:[row]}).comparisons,[]);
  assert.equal(facts(points,{model:999}),undefined);
  const more = points.map((p,i)=>i===2?{...p,games:4000}:p);
  assert.equal(facts(more).comparisons[0].growth,3000);
  assert.deepEqual(rises(), { "427021": { previousMean: 4.5, mean: 4.4, topFourGain: 2 } });
  for (const change of [{ games: 999 }, { mean: 4.41 }, { topFourRate: 0.519 }]) {
    assert.deepEqual(rises([points[0], points[1], { ...points[2], ...change }]), {});
  }
  assert.deepEqual(rises([{ ...points[0], games: 999 }, points[1], points[2]]), {});
  assert.deepEqual(rises([points[0], points[2]]), {});
  assert.deepEqual(rises([points[0], { ...points[1], clusterId: "427022" }, points[2]]), {});
  assert.deepEqual(rises(points, { isolatedBindings: [row] }), {});
  assert.deepEqual(rises(points, { rows: [{ ...row, teamId: "other" }] }), {});
  assert.deepEqual(rises(points, { updatedAt: batches[0].capturedAt }), {});
});

test("武器芬妮换绑后按当批棋盘展示同一别名，保留九级历史，六级新线不跨组比较", () => {
  const sectionId = "bodyguard-jax-seraphine";
  const lv9 = "3bb4bba6-3b41-4833-8c1a-6cc2a7d6fd7d";
  const lv6 = "ffb93b66-c3cc-4630-8cf4-fef7a19055ee";
  const input = { ...archive, seasonId: "s19-live", queue: "RANKED", rankedScope: "international",
    patch: "19.1c", build: "6110175", model: 430, days: 1, sourceUrl: "https://www.metatft.com/comps" };
  const jax = { sectionId, name: "武器芬妮", carryIds: ["jax"], trendOnly: true, mean: 4.18, topFourRate: .54, winRate: .21 };
  const before = "2026-12-12T14:00:00.000Z", after = "2026-12-13T14:00:00.000Z";
  const history = appendCompTrendBatch(null, { ...input, updatedAt: before,
    rows: [{ ...jax, clusterId: "430058", teamId: lv9, games: 3280, mean: 4.61 }] });
  const refreshed = appendCompTrendBatch(history, { ...input, updatedAt: after,
    rows: [{ ...jax, clusterId: "430010", teamId: lv6, games: 38848 }] });
  const model = buildCompTrendModel(refreshed, { ...season, id: input.seasonId }, new Map([[sectionId, new Set([lv9, lv6])]]));
  for (const [at, slug, games] of [[before, "lv9", 3280], [after, "lv6", 38848]]) {
    const rows = selectTrendRows(model.tracks, at, "score", "value", "all");
    assert.equal(rows.length, 1);
    assert.equal(rows[0].track.name, "武器芬妮");
    assert.equal(rows[0].track.alias, "护卫贾克斯");
    assert.ok(rows[0].track.searchNames.includes("护卫贾克斯"));
    assert.equal(rows[0].track.href, "/guides/bodyguard-jax-seraphine?team=" + slug);
    assert.equal(rows[0].point.games, games);
    assert.equal(rows[0].point.previous, undefined);
  }
});

test("hero augment clusters stay out of regular trend tracks and discoveries", () => {
  const input = {
    seasonId: archive.seasonId, set: archive.set, queue: archive.queue, source: archive.source,
    sourceUrl: archive.sourceUrl, patch: "19.1c", model: 429, days: 3, updatedAt: "2026-11-25T12:00:00Z",
    rows: [
      { ...classical, clusterId: "429003", games: 120, mean: 4.1, topFourRate: .55, winRate: .15 },
      { sectionId: "hero-guide", teamId: "hero-board", name: "远程奥拉夫", carryIds: ["olaf"],
        heroAugment: true, clusterId: "429034", games: 123, mean: 4.2, topFourRate: .55, winRate: .12 },
    ],
  };
  const older = { ...hotfix, model: 429 };
  const history = { ...archive, batches: [...oldBatches, older], discoveries: [...archive.discoveries,
    { id: "previous-hero-sighting", batchId: older.id, clusterId: "429010" }] };
  const review = {
    queue: { normal: [] }, matchQueue: input.queue, set: input.set, model: input.model, days: input.days,
    patch: input.patch, updatedAt: input.updatedAt, allGroups: [{ id: "429010", sourceKey: "DA_Elise19_HeroAugment" }],
  };
  const refreshed = appendCompTrendBatch(history, input, { review });
  assert.ok(refreshed.series.some(track => track.points.some(point => point.clusterId === "429003")));
  assert.ok(refreshed.series.every(track => track.sectionId !== "hero-guide"));
  assert.deepEqual(refreshed.discoveries, archive.discoveries);
});

test("an isolated re-observation retracts only its same-batch trend point and cannot backfill it", () => {
  const row = { ...classical, ...classical.points.at(-1), clusterId: "428004" };
  const input = { ...archive, patch: hotfix.patch, model: hotfix.model, days: 3, updatedAt: "2026-11-24T06:00:00Z" };
  const withPoint = appendCompTrendBatch(archive, { ...input, rows: [row] });
  const isolatedBindings = [{ clusterId: row.clusterId }];
  const latest = appendCompTrendBatch(withPoint, { ...input, rows: [], isolatedBindings });
  assert.deepEqual(latest.series[0].points, classical.points);

  const observation = { ...input, isolatedBindings, allGroups: [{ ...row, id: row.clusterId }] };
  const bindings = { model: input.model, set: input.set, queue: input.queue, rows: [row] };
  assert.deepEqual(importCompTrendObservation(observation, bindings, input).rows, []);
});

test("the Classical Jhin track keeps both samples across the 427 to 428 change and excludes their delta", () => {
  const first428 = archive.batches.findIndex(batch => Number(batch.model) === 428);
  assert.ok(first428 > 0);
  const batches = archive.batches.slice(0, first428 + 1);
  const earlier = batches.at(-2);
  const latest = batches.at(-1);
  assert.equal(Number(earlier.model), 427);
  const trend = build({ ...archive, batches }, season, {
    build: latest.build, effectiveAt: latest.effectiveAt, updateId: "pbe-6018196",
  });
  const track = trend.tracks.find(track => track.id === classical.id);
  assert.ok(track);
  assert.equal(track.href, "/guides/classical-jhin?team=lv8");
  assert.equal(track.points.at(-2).at, earlier.capturedAt);
  assert.equal(track.points.at(-1).at, latest.capturedAt);
  assert.notEqual(track.points.at(-2).segment, track.points.at(-1).segment);
  const readings = trendReadings(track, track.points.at(-1));
  assert.deepEqual(readings.map(p => p.at), batches.map(b => b.capturedAt));
  const changes = trendGroupChanges(trend.timeline, [readings]);
  assert.deepEqual(changes.map(c => [c.before.at, c.after.at]), [[earlier.capturedAt, latest.capturedAt]]);
  assert.equal(trendPatchLabel("19.1b 实装"), "19.1b 热补");
  assert.equal(trendPatchLabel("19.1 实装"), "19.1");
  assert.equal(track.points.at(-1).previous, undefined);
  assert.ok(trend.patches.some(patch => patch.at === latest.effectiveAt && patch.href === "/updates?entry=pbe-6018196"));
  assert.ok(trend.patches.every(patch => patch.label !== earlier.patch + " 首批"));
});

test("ranked hotfixes keep separate verified links under the same patch label", () => {
  const first = { ...hotfix, id: "ranked-original", build: "6072346",
    effectiveAt: "2026-12-03T03:54:11Z", capturedAt: "2026-12-03T07:00:00Z" };
  const technical = { ...first, id: "ranked-technical", build: "6080000",
    effectiveAt: "2026-12-07T18:01:00Z", capturedAt: "2026-12-07T21:00:00Z" };
  const balance = { ...first, id: "ranked-balance", build: "6086653",
    effectiveAt: "2026-12-09T00:54:49Z", capturedAt: "2026-12-09T01:05:40.703Z" };
  const ranked = { ...archive, seasonId: "s19-live", queue: "RANKED", scope: "international",
    batches: [first, technical, balance], series: [], discoveries: [] };
  const trend = build(ranked, { ...season, id: ranked.seasonId });
  assert.deepEqual(trend.patches.map(({ at, href }) => [at, href]), [
    [first.effectiveAt, "/updates?entry=ranked-19-1b"],
    [balance.effectiveAt, "/updates?entry=ranked-19-1b-20261208"],
  ]);
});

test("a same-build rank and window switch breaks the trend and keeps one real point on either side", () => {
  const tiers = ["PLATINUM", "EMERALD", "DIAMOND", "MASTER", "GRANDMASTER", "CHALLENGER"];
  const first = { ...hotfix, id: "all-ranks", capturedAt: "2026-12-07T08:00:00Z", patch: "19.1b", build: "6072346" };
  const latestAt = "2026-12-08T08:00:00.000Z";
  const ranked = { ...archive, seasonId: "s19-live", queue: "RANKED", scope: "international",
    batches: [first], discoveries: [], series: [{ ...classical, id: classical.sectionId + ":" + classical.teamId,
      points: [{ ...classical.points.at(-1), batchId: first.id }] }] };
  const input = { ...ranked, build: first.build, patch: first.patch, model: first.model, days: 1,
    rankedScope: "international", statsUrl: "https://api-hc.metatft.com/tft-comps-api/comps_stats?rank=" + tiers.join(","),
    updatedAt: latestAt, rows: [{ ...classical, ...classical.points.at(-1), mean: 4.38 }] };
  const history = appendCompTrendBatch(ranked, input);
  assert.equal(history.batches.length, 2);
  assert.equal(history.batches.at(-1).rank, tiers.slice().sort().join(","));
  const model = build(history, { ...season, id: ranked.seasonId }, {
    build: first.build, effectiveAt: "2026-12-03T04:00:00Z", updateId: "ranked-19-1b", tierFilter: tiers, trendWindowDays: 1,
  });
  const [track] = model.tracks;
  assert.deepEqual(track.points.map(p => p.at), [first.capturedAt, latestAt]);
  assert.notEqual(track.points[0].segment, track.points[1].segment);
  assert.equal(track.points.at(-1).previous, undefined);
  assert.equal(model.snapshots.at(-1).previousAt, undefined);
  assert.deepEqual(model.rankChanges, [{ at: latestAt, label: "改取白金以上 · 近 1 天" }]);
  assert.equal(model.windowDays, 1);
  assert.equal(track.recommended, true);

  // A rank-only switch must not carry over yesterday's placement even within the same patch and window.
  const emeraldAt = "2026-12-09T08:00:00.000Z";
  const emerald = appendCompTrendBatch(history, { ...input, updatedAt: emeraldAt,
    statsUrl: input.statsUrl.replace("PLATINUM,", "") });
  const switched = build(emerald, { ...season, id: ranked.seasonId });
  const points = switched.tracks[0].points;
  assert.deepEqual(points.map(p => p.at), [first.capturedAt, latestAt, emeraldAt]);
  assert.notEqual(points[1].segment, points[2].segment);
  assert.equal(points[2].previous, undefined);
  assert.equal(switched.snapshots.at(-1).previousAt, undefined);
  assert.deepEqual(switched.rankChanges, [...model.rankChanges, { at: emeraldAt, label: "改取翡翠以上" }]);
});

test("the patch debut links to its own build when subsequent builds reuse the patch label", () => {
  const debut = {
    ...hotfix, id: "initial-19.1c", patch: "19.1c", build: "6028987",
    capturedAt: "2026-11-25T02:12:31.746Z", effectiveAt: "2026-11-24T23:36:09Z",
    patchUrl: "https://matches3.metatft.com/PBE1_4536967443.json",
  };
  const later = {
    ...debut, id: "later-19.1c", build: "6037882",
    capturedAt: "2026-11-27T01:43:16.176Z", effectiveAt: "2026-11-26T03:29:46Z",
    patchUrl: "https://matches3.metatft.com/PBE1_4537316014.json",
  };
  const active = { build: later.build, effectiveAt: later.effectiveAt, updateId: "pbe-6035832" };
  assert.deepEqual(build({ ...archive, batches: [debut, later] }, season, active).patches, [
    { at: debut.effectiveAt, label: "19.1c 实装", href: "/updates?entry=pbe-6028987" },
  ]);
  assert.deepEqual(build({ ...archive, batches: [later] }, season, active).patches, [
    { at: later.effectiveAt, label: "19.1c 实装", href: later.patchUrl },
  ]);
});

test("a missing sample rules out the delta until the following comparable batch", () => {
  const batches = archive.batches.filter(batch => Number(batch.model) === 427).slice(0, 4).map((batch, index) => ({
    ...batch, capturedAt: new Date(Date.UTC(2026, 10, 18 + index, 12)).toISOString(),
  }));
  assert.equal(batches.length, 4);
  const series = { ...classical, name: "四炫酷德莱文", points: classical.points.filter(point => point.batchId !== batches[1].id) };
  const partial = build({ ...archive, batches: batches.slice(0, 3), series: [series] }).tracks[0];
  assert.equal(partial.name, "四大触打击乐德莱文");
  assert.deepEqual(partial.points.map(point => point.at), [batches[0].capturedAt, batches[2].capturedAt]);
  assert.notEqual(partial.points[0].segment, partial.points[1].segment);
  assert.deepEqual(trendReadings(partial, partial.points.at(-1)), partial.points);
  assert.equal(partial.points.at(-1).previous, undefined);

  const resumed = build({ ...archive, batches, series: [series] }).tracks[0];
  const [previous, current] = resumed.points.slice(-2);
  assert.equal(previous.segment, current.segment);
  assert.equal(current.previous.at, previous.at);
  assert.equal(current.previous.mean, previous.mean);
});

test("each UTC day uses its latest batch for every track without filling back a missing sample", () => {
  const dates = ["2026-11-20T09:00:00Z", "2026-11-20T23:00:00Z", "2026-11-21T10:00:00Z"];
  const batches = archive.batches.slice(0, 3).map((batch, i) => ({ ...batch, capturedAt: dates[i] }));
  const history = { ...archive, batches, series: [classical] };
  const trend = build(history);
  assert.deepEqual(trend.days, dates.slice(1));
  assert.deepEqual(trend.tracks[0].points.map(point => point.at), dates.slice(1));
  const series = { ...classical, points: classical.points.filter(point => point.batchId !== batches[1].id) };
  assert.deepEqual(build({ ...history, series: [series] }).tracks[0].points.map(point => point.at), [dates[2]]);
});

test("nearby batches on opposite UTC dates keep only the latest display point and preserve the archive", () => {
  const dates = ["2026-12-05T23:00:00Z", "2026-12-06T23:40:00Z", "2026-12-07T00:01:00Z",
    "2026-12-07T00:20:00Z"];
  const batches = oldBatches.slice(0, dates.length).map((batch, i) => ({ ...batch, capturedAt: dates[i] }));
  const history = { ...archive, batches, series: [classical] };
  const trend = build(history);
  assert.deepEqual(trend.days, [dates[0], dates[3]]);
  assert.deepEqual(trend.tracks[0].points.map(point => point.at), trend.days);
  assert.deepEqual(history.batches.map(batch => batch.capturedAt), dates);
});

test("a pre-effective batch stays historical, and an unavailable board cannot link to a different board", () => {
  const active = { build: hotfix.build, effectiveAt: "2026-11-24T02:00:00Z", updateId: "s19-pbe-hotfix" };
  const stale = build(archive, season, active);
  assert.equal(stale.currentPatchPending, true);
  assert.equal(stale.tracks[0].recommended, false);
  const model = buildCompTrendModel(archive, season, new Map([[classical.sectionId, new Set()]]));
  assert.equal(model.tracks[0].href, undefined);
  assert.deepEqual(selectTrendRows(model.tracks, model.days.at(-1), "mean", "value", "all"), []);
  assert.ok(model.tracks[0].points.length);
  const from = "/?view=comp-trends#comp-trends";
  assert.equal(validHomeReturn(from), from);
  assert.equal(validHomeReturn("/?view=tier-wall#comp-trends"), undefined);
});

test("trend pick rate uses only the total player finishes of the same batch", () => {
  const [before, after] = archive.batches;
  const batches = [
    { ...before, capturedAt: "2026-11-20T12:00:00Z", totalFinishes: 294403 },
    { ...after, capturedAt: "2026-11-21T12:00:00Z", totalFinishes: null },
  ];
  const history = { ...archive, batches, series: [classical] };
  const track = build(history).tracks[0];
  assert.equal(track.points[0].pickRate, track.points[0].games / batches[0].totalFinishes);
  assert.equal(track.points[1].pickRate, null);
  assert.equal(build({ ...history, batches: [{ ...batches[0], totalFinishes: 1 }] }).tracks[0].points[0].pickRate, null);
});

test("a skipped date or a changed cluster separates comparison segments even under the same patch", () => {
  const [before, after] = archive.batches;
  const history = { ...archive, batches: [before, { ...after, capturedAt: "2026-11-25T01:00:00Z" }] };
  const gap = build(history).tracks[0];
  assert.notEqual(gap.points[0].segment, gap.points[1].segment);
  assert.equal(gap.points.at(-1).previous, undefined);

  const series = { ...classical, points: classical.points.map(point =>
    point.batchId === after.id ? { ...point, clusterId: "reassigned" } : point) };
  const changed = build({ ...history, batches: [before, { ...after, capturedAt: "2026-11-22T01:00:00Z" }], series: [series] }).tracks[0];
  assert.notEqual(changed.points[0].segment, changed.points[1].segment);
});

test("a patch change retains both observed points and excludes their delta", () => {
  const [before, after] = archive.batches;
  const first = { ...before, capturedAt: "2026-11-23T15:00:00Z", effectiveAt: "2026-11-23T10:00:00Z", build: "older", patch: "19.1a" };
  const next = { ...after, capturedAt: "2026-11-24T15:00:00Z", effectiveAt: "2026-11-24T10:00:00Z", build: "newer", patch: "19.1b" };
  const history = { ...archive, batches: [first, next], series: [classical] };
  const track = build(history).tracks[0];
  assert.deepEqual(track.points.map(point => point.at), [first.capturedAt, next.capturedAt]);
  assert.notEqual(track.points[0].segment, track.points[1].segment);
  assert.equal(track.points.at(-1).previous, undefined);
});

test("a different edition or incompatible queue cannot appear as current trends", () => {
  const live = { ...season, id: "s19-live" };
  assert.ok(build(archive));
  assert.equal(build(archive, { ...season, id: "s18-pbe" }), undefined);
  assert.equal(build(archive, live), undefined);
  assert.equal(build({ ...archive, queue: "1100" }), undefined);

  const ranked = { ...archive, seasonId: live.id, scope: "international", queue: "1100" };
  assert.ok(build(ranked, live));
  for (const queue of ["PBE", "1090", "6080"]) {
    assert.equal(build({ ...ranked, queue }, live), undefined);
  }
  assert.equal(build({ ...ranked, scope: "CN" }, live), undefined);
});

test("discoveries keep their observed batch dates and omit events without an archived batch", () => {
  const trend = build({ ...archive, discoveries: [...archive.discoveries, {
    id: "no-matching-batch", batchId: "not-in-history", name: "未入库", kind: "new", reason: "test fixture",
  }] });
  const events = new Map(archive.discoveries.map(event => [event.id, event]));
  const batches = new Map(archive.batches.map(batch => [batch.id, batch]));
  assert.equal(trend.discoveries.find(event=>event.id==="jhin-miss-fortune").kind,"分组记录");
  assert.ok(!trend.discoveries.some(event=>event.kind==="新阵容" && !event.units?.length));
  assert.ok(trend.discoveries.some(event => event.kind === "打法变化"));
  assert.ok(trend.discoveries.every(event => event.id !== "no-matching-batch"));
  for (const [index, event] of trend.discoveries.entries()) {
    const source = events.get(event.id);
    assert.equal(event.at, batches.get(source.batchId).capturedAt);
    assert.equal(event.patch, batches.get(source.batchId).patch);
    assert.ok(event.reason);
    assert.equal(event.status, source.status === "待交叉核对" ? "待复核" : source.status);
    if (index > 0) assert.ok(Date.parse(event.at) <= Date.parse(trend.discoveries[index - 1].at));
  }
});

test("a repeated discovery from one model is shown once with its most recent observed date", () => {
  const [older, latest] = archive.batches.filter(batch => Number(batch.model) === 427);
  const discovery = { clusterId: "test-comp", name: "待核体系", kind: "new", reason: "需核定棋盘", status: "待交叉核对" };
  const trend = build({
    ...archive,
    batches: [older, latest],
    discoveries: [
      { ...discovery, id: "older-event", batchId: older.id },
      { ...discovery, id: "latest-event", batchId: latest.id },
    ],
  });
  assert.deepEqual(trend.discoveries.map(event => [event.id, event.at]), [["latest-event", latest.capturedAt]]);
});

test("ranked discoveries retain their sampling scopes on the day of a cohort switch", () => {
  const older = { ...oldBatches[0], capturedAt: "2026-12-08T04:37:00Z" };
  const latest = { ...older, id: "platinum", capturedAt: "2026-12-08T07:23:00Z", windowDays: 1,
    rank: "PLATINUM,EMERALD,DIAMOND,MASTER,GRANDMASTER,CHALLENGER" };
  const discovery = { clusterId: "test-comp", name: "待核体系", kind: "new", reason: "需核定棋盘" };
  const live = { ...season, id: "s19-live" };
  const trend = build({ ...archive, seasonId: live.id, queue: "RANKED", scope: "international",
    batches: [older, latest],
    discoveries: [older, latest].map(batch => ({ ...discovery, id: batch.id, batchId: batch.id })),
  }, live);
  assert.deepEqual(trend.discoveries.map(event => event.sampleScope), ["白金以上 · 近 1 天", "全段位 · 近 3 天"]);
  assert.equal(trend.sampleRank, "CHALLENGER,DIAMOND,EMERALD,GRANDMASTER,MASTER,PLATINUM");
  assert.equal(trend.windowDays, 1);
});

test("family changes keep the old observations without linking two different boards", () => {
  const dates = ["2026-11-21","2026-11-22","2026-11-23","2026-11-24","2026-11-25"];
  const batches = dates.map((day, i) => ({ ...archive.batches[0], capturedAt: day + "T15:00:00Z", id: String(i) }));
  const variants = ["四古典烬","三爵士史密奇"];
  const series = Array.from({ length: 13 }, (_, i) => ({
    ...classical, id: String(i), teamId: String(i), name: variants[i] ?? "阵容" + i,
    points: batches.flatMap((b, day) => (i === 0 && day > 2) || (i === 1 && day < 3) ? [] :
      [{ ...classical.points[0], batchId: b.id, mean: 3 + i / 10 }]),
  }));
  const allBoards = new Map([[classical.sectionId, new Set(series.map(t => t.teamId))]]);
  const history = { ...archive, batches, series, families: [{ name: "古典乐烬", members: ["1", "0"] }] };
  const trend = buildCompTrendModel(history, season, allBoards);
  const jhin = trend.tracks.find(t => t.name === "古典乐烬");
  assert.equal(jhin.points[3].previous, undefined);
  assert.deepEqual(trendReadings(jhin, jhin.points[4]), jhin.points);
  assert.notEqual(jhin.points[2].segment, jhin.points[3].segment);
  assert.deepEqual(jhin.points.map(p => p.at), dates.map(date => date + "T15:00:00Z"));
  assert.equal(jhin.points[0].board.name, variants[0]);
  assert.equal(jhin.points.at(-1).board.name, variants[1]);
  assert.equal(jhin.points[0].mean, series[0].points[0].mean);
  assert.equal(jhin.points.at(-1).mean, series[1].points.at(-1).mean);
});

test("all equipped carries match their fee tiers, including seven-cost carries and ties within a tier", () => {
  const series = [{ ...classical, carryIds: ["jhin", "missing", "baron-nashor", "miss-fortune", "seraphine", "jhin"] }];
  const units = [...season.units,
    { id: "baron-nashor", name: "纳什男爵", nameEn: "Baron Nashor", cost: 7 },
    { id: "miss-fortune", name: "厄运小姐", nameEn: "Miss Fortune", cost: 5 },
    { id: "seraphine", name: "萨勒芬妮", nameEn: "Seraphine", cost: 2 },
  ];
  const { tracks, days } = build({ ...archive, series }, { ...season, units });
  assert.equal(tracks[0].cost, 4);
  assert.equal(tracks[0].image, season.units[0].image);
  assert.deepEqual(tracks[0].costs, [2, 4, 5]);
  assert.ok(tracks[0].searchNames.includes("萨勒芬妮"));
  for (const cost of [2, 4, 5]) {
    assert.deepEqual(selectTrendRows(tracks, days.at(-1), "mean", "value", "cost:" + cost).map(row => row.track), tracks);
  }
  assert.deepEqual(selectTrendRows(tracks, days.at(-1), "mean", "value", "cost:1"), []);
});

test("nearby daily closes use the actual observation closest to 24 hours ago, never a later snapshot", () => {
  const dates = ["2026-12-11T02:57:33Z", "2026-12-11T19:19:22Z", "2026-12-12T02:57:28Z"];
  const batches = dates.map((capturedAt, i) => ({ ...oldBatches[i], capturedAt, windowDays: 1 }));
  const { tracks: [track], snapshots } = build({ ...archive, batches });
  assert.deepEqual(snapshots.map(sample => sample.at), dates.slice(1));
  assert.equal(snapshots.at(-1).previousAt, dates[0]);
  const latest = track.points.at(-1);
  assert.equal(latest.previous.at, dates[0]);
  assert.equal(latest.previous.pickRate, classical.points[0].games / batches[0].totalFinishes);
  const times = trendReadings(track, latest).map(p => p.at);
  assert.deepEqual(times, dates);
  assert.deepEqual(dailyTrendTimes(times), [dates[0], dates[2]], "03:19 和 10:57 属于同一北京时间日期");
  assert.deepEqual(trendReadings(track, track.points[0]).map(p => p.at), dates.slice(0, 2));
  assert.equal(build({ ...archive, batches: batches.slice(1) }).tracks[0].points.at(-1).previous, undefined);
  for (const middle of [undefined, { ...classical.points[1], clusterId: "other" }, { ...classical.points[1], games: 99 }]) {
    const series = [{ ...classical, points: [classical.points[0], middle, classical.points[2]].filter(Boolean) }];
    const isolated = build({ ...archive, batches, series }).tracks[0];
    assert.equal(isolated.points.at(-1).previous, undefined);
    const kept = trendReadings(isolated, isolated.points.at(-1));
    const rebound = middle?.clusterId === "other";
    assert.deepEqual(kept.map(p => p.at), rebound ? dates : [dates[0], dates[2]]);
    assert.equal(new Set(kept.map(p => p.segment)).size, kept.length);
    assert.equal(trendGroupChanges(batches.map(b => ({ at: b.capturedAt, model: b.model })), [kept]).length,
      rebound ? 2 : 0, "缺测不等于分组调整");
  }
});

test("趋势图每个北京时间日期只取与终点最接近的一批，缺日断开", () => {
  const times = [
    "2026-12-07T07:00:00Z",
    "2026-12-09T13:00:00Z",
    "2026-12-09T19:00:00Z", "2026-12-10T06:00:00Z", "2026-12-10T08:00:00Z", "2026-12-10T13:00:00Z",
    "2026-12-11T07:00:00Z",
  ];
  assert.deepEqual(dailyTrendTimes(times), [times[0], times[1], times[4], times[6]]);
  assert.deepEqual(dailyTrendTimes(times.slice(2, 6)), [times[5]]);
});

test("the selected date re-ranks the full cohort, including new entries and excluding stale or small samples", () => {
  const [a, b] = oldBatches.filter(batch => batch.id.endsWith("evening"));
  const series = Array.from({ length: 13 }, (_, i) => ({
    ...classical, id: String(i),
    points: [{ ...classical.points[0], mean: 3 + i / 10 }, { ...classical.points[2], mean: 5 - i / 10 }],
  }));
  series[0].points.pop();
  series[12].points.shift();
  series[2].points[1].games = 99;
  const model = build({ ...archive, batches: [a, b], series });
  const ids = at => selectTrendRows(model.tracks, at, "mean", "value", "all").map(row => row.track.id);
  assert.equal(ids(a.capturedAt)[0], "0");
  assert.equal(ids(b.capturedAt)[0], "12");
  assert.equal(ids(b.capturedAt).length, 11);
  assert.ok(!ids(b.capturedAt).includes("0") && !ids(b.capturedAt).includes("2"));
  assert.ok(!ids(a.capturedAt).includes("12"));
});

test("日期菜单保留全季，按天和分时以所选日期为止只显示七个自然日", () => {
  const batches = Array.from({ length: 23 }, (_, i) => ({
    ...archive.batches[0], id: "day-" + i, capturedAt: new Date(Date.UTC(2026, 10, i + 1, 12)).toISOString(),
  }));
  const series = [{ ...classical, points: batches.map(batch => ({ ...classical.points[0], batchId: batch.id })) }];
  const { days, tracks: [track] } = build({ ...archive, batches, series });
  assert.deepEqual(days, batches.map(batch => batch.capturedAt));
  for (const i of [2, 12, 22]) {
    const times = trendReadings(track, track.points[i]).map(p => p.at);
    const expected = days.slice(Math.max(0, i - 6), i + 1);
    assert.deepEqual(times, expected);
    assert.deepEqual(dailyTrendTimes(times), expected);
  }
});

test("周视图从北京时间零点开始，缺日不向前补，切分组不丢旧点", () => {
  const dates = ["2026-12-22T15:59Z", "2026-12-22T16:00Z", "2026-12-23T00:12Z",
    "2026-12-28T13:48Z", "2026-12-29T00:07Z"];
  const batches = oldBatches.map((b, i) => ({ ...b, capturedAt: dates[i], model: i < 3 ? 431 : 432 }));
  const model = build({ ...archive, batches, series: [classical] });
  const track = model.tracks[0];
  const week = trendReadings(track, track.points.at(-1));
  assert.deepEqual(week.map(p => p.at), dates.slice(1));
  assert.deepEqual(dailyTrendTimes(week.map(p => p.at)), dates.slice(2));
  assert.notEqual(week[1].segment, week[2].segment);
  assert.equal(track.points.at(-1).previous, undefined);
});

test("日内分组切换保留原始两侧且不穿越所选日期，失去收盘数据也保留早盘", () => {
  const dates = ["2026-12-27T00:03Z", "2026-12-27T12:02Z", "2026-12-28T00:03Z",
    "2026-12-28T13:48Z", "2026-12-29T00:07Z"];
  const batches = oldBatches.map((b, i) => ({ ...b, capturedAt: dates[i], model: i < 3 ? 431 : 432 }));
  const points = batches.map((b, i) => ({ ...classical.points[i], clusterId: i < 3 ? 431018 : 432018 }));
  const model = build({ ...archive, batches, series: [{ ...classical, points }] });
  const track = model.tracks[0];
  const full = trendReadings(track, track.points.at(-1));
  assert.deepEqual(full.map(s => s.at), dates);
  assert.deepEqual(dailyTrendTimes(dates), [dates[0], dates[2], dates[4]]);
  assert.deepEqual(trendReadings(track, track.points[0]).map(s => s.at), dates.slice(0, 2));
  assert.notEqual(full[2].segment, full[3].segment);
  assert.equal(track.points.at(-1).previous, undefined);
  const [mark] = trendGroupChanges(model.timeline, [full]);
  assert.deepEqual([mark.before.at, mark.after.at], dates.slice(2, 4));
  const missing = build({ ...archive, batches, series: [{ ...classical, points: points.filter((_, i) => i !== 1) }] });
  const other = missing.tracks[0];
  assert.deepEqual(trendReadings(other, other.points.at(-1)).map(s => s.at), dates.filter((_, i) => i !== 1));
});

test("performance converts actual placement points, not popularity, to a lobby baseline of 100", () => {
  const average = { games: 500, mean: 4.5, topFourRate: .5, winRate: .125 };
  assert.equal(trendScore(average), 100);
  const lobby = [10, 8, 7, 6, 3, 2, 1, 0];
  lobby.forEach((earned, i) => {
    const sample = { mean: i + 1, topFourRate: Number(i < 4), winRate: Number(i === 0), games: 500 };
    assert.ok(Math.abs(trendScore(sample) - 100 * earned / 4.625) < 1e-9);
  });
  const strong = { ...average, mean: 4.1, topFourRate: .59 };
  assert.equal(trendScore(strong), trendScore({ ...strong, games: 500000 }));
  assert.equal(trendScore({ ...strong, games: 250 }), (100 + trendScore(strong)) / 2);
  const point = { score: 105.43, previous: { score: 105.36 } };
  assert.equal(formatTrendMetric(point, "score"), "105.4");
  assert.equal(trendChange(point, "score"), 0);
});

test("trend sorting combines the selected guide style and carry cost, independent of the score", () => {
  const model = buildCompTrendModel(archive, season, boards, undefined, () => "84");
  const at = model.days.at(-1);
  const rows = (scope, fee) => selectTrendRows(model.tracks, at, "score", "value", scope, fee);
  assert.equal(rows("style:84", 4)[0].value, trendScore(classical.points.at(-1)));
  assert.deepEqual(rows("style:84", 3), []);
  assert.deepEqual(rows("style:95", 4), []);
  assert.equal(rows("all")[0].value, rows("style:84", 4)[0].value);
});

test("placement improvement, rising play rate and win rate follow separate measurements", () => {
  const point = { at: "now", mean: 4.12, pickRate: .0274, winRate: .095, topFourRate: .592,
    previous: { mean: 4.16, pickRate: .0242, winRate: .12, topFourRate: .5921 } };
  const tracks = [{ id: "ashe", href: "/guides/ocean-ashe-lulu", points: [point], recommended: true }, { id: "new", href: "/guides/new", points: [{ ...point, previous: undefined }] }];
  const match = (metric, order) => selectTrendRows(tracks, "now", metric, order, "all").map(row => row.track.id);
  assert.deepEqual(match("mean", "up"), ["ashe"]);
  assert.deepEqual(match("mean", "down"), []);
  assert.deepEqual(match("pickRate", "up"), ["ashe"]);
  assert.deepEqual(match("winRate", "down"), ["ashe"]);
  assert.deepEqual(match("topFourRate", "up"), []);
  assert.deepEqual(match("topFourRate", "down"), []);
  assert.equal(trendChange(point, "mean"), -.04);
  assert.equal(trendChange(point, "pickRate"), .3);
  assert.equal(trendChange({ ...point, pickRate: null }, "pickRate"), undefined);
  assert.equal(selectTrendRows(tracks, "now", "mean", "value", "recommended").length, 1);
});

test("appendCompTrendBatch rejects malformed >=100-game regular rows while skipping small samples", () => {
  const baseInput = {
    seasonId: archive.seasonId, set: archive.set, queue: archive.queue, source: archive.source,
    sourceUrl: archive.sourceUrl, patch: "19.1c", model: 429, days: 3, updatedAt: "2026-11-26T12:00:00Z",
  };
  // Small sample (<100 games) is cleanly skipped without error
  const withSmall = appendCompTrendBatch(archive, {
    ...baseInput,
    rows: [
      { ...classical, clusterId: "429003", games: 180, mean: 4.1, topFourRate: 0.55, winRate: 0.14 },
      { ...classical, clusterId: "429099", teamId: "small-team", games: 42, mean: 3.9, topFourRate: 0.6, winRate: 0.2 },
    ],
  });
  assert.ok(!withSmall.series.some(s => s.teamId === "small-team"));

  // Malformed qualified regular row (>=100 games but missing sectionId or invalid winRate > topFourRate) throws instead of silent gap
  assert.throws(() => appendCompTrendBatch(archive, {
    ...baseInput,
    rows: [{ ...classical, sectionId: "", clusterId: "429003", games: 180, mean: 4.1, topFourRate: 0.55, winRate: 0.14 }],
  }), /字段缺失或指标异常/);
  assert.throws(() => appendCompTrendBatch(archive, {
    ...baseInput,
    rows: [{ ...classical, clusterId: "429003", games: 180, mean: 4.1, topFourRate: 0.30, winRate: 0.50 }],
  }), /字段缺失或指标异常/);
});

test("趋势从同一组整行映射代表盘，缺卡、重卡、跨组或主力不符只保留分组记录",()=>{
  const ids=["jhin","a","b","c","d","e","f","g","h"];
  const units=ids.map(id=>({id,name:id,image:"/"+id,cost:4,nameEn:id}));
  const unitNames=new Map(ids.map(id=>[id,id])), unitIds=new Map(ids.map(id=>["src_"+id,id]));
  const input={...archive,model:427,days:3,patch:"19.1",updatedAt:oldBatches[0].capturedAt,rows:[]};
  const review={...input,matchQueue:input.queue,queue:{normal:[{id:"427032",source:{builds:[{role:"输出",unitId:"jhin"}]}}]}};
  const event = list => {
    const allGroups=[{id:"427032",games:1234,mean:4.2,topFourRate:.54,winRate:.11,
      roster:list.map(id=>"src_"+id).join(", ")}];
    const history=appendCompTrendBatch(undefined,input,{review:{...review,allGroups},unitNames,unitIds});
    return history.discoveries[0];
  };
  const complete=event(ids);
  assert.deepEqual(complete.representativeIds,ids);
  assert.equal(complete.games,1234);
  const model=build({...archive,discoveries:[{...complete,batchId:"nov23-morning"}]},{...season,units});
  assert.equal(model.discoveries[0].kind,"新阵容");
  assert.equal(model.discoveries[0].level,9);
  assert.deepEqual(model.discoveries[0].units.map(u=>u.name),ids);
  for(const invalid of [ids.slice(1),["jhin"],[...ids,"bad"],[...ids,"a"]])
    assert.equal(event(invalid).representativeIds,undefined);
});
