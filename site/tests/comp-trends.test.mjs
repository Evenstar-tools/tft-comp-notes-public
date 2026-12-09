import assert from "node:assert/strict";
import test from "node:test";
import { buildCompTrendModel, selectTrendWindow, trendPatchLabel, trendSegmentConnections } from "../domain/comp-trends.ts";
import { appendCompTrendBatch, importCompTrendObservation } from "../scripts/refresh-comp-trends.mjs";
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
const season = { id: archive.seasonId, units: [{ id: "jhin", cost: 4, image: "/assets/datatft/jhin-portrait.jpg" }] };
const boards = new Map([[classical.sectionId, new Set([classical.teamId])]]);
const build = (history, edition = season, active) => buildCompTrendModel(history, edition, boards, active);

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
  const [old, recent] = track.points.slice(-2);
  const [bridge] = trendSegmentConnections(track, new Set(trend.days));
  assert.deepEqual(bridge.segment, [old, recent].map(point => ({ x: Date.parse(point.at.slice(0, 10)), y: point.strength })));
  assert.deepEqual(trendSegmentConnections(track, new Set([recent.at])), []);
  const renamedBoard = { ...track, points: [{ ...old, board: { name: "原盘", href: "/guides/original" } },
    { ...recent, board: { name: "新盘", href: "/guides/replacement" } }] };
  assert.deepEqual(trendSegmentConnections(renamedBoard, new Set(trend.days)), []);
  assert.equal(trendPatchLabel("19.1b 实装"), "19.1b 热补");
  assert.equal(trendPatchLabel("19.1 实装"), "19.1");
  assert.equal(track.delta, undefined);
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
  assert.equal(track.delta, undefined);
  assert.equal(trendSegmentConnections(track, new Set(model.days)).length, 1);
  assert.deepEqual(model.rankChanges, [{ at: latestAt, label: "改取白金以上 · 近 1 天" }]);
  assert.equal(model.windowDays, 1);
  assert.equal(track.recommended, true);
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
  assert.equal(trendSegmentConnections(partial, new Set(batches.map(batch => batch.capturedAt))).length, 1);
  assert.equal(partial.delta, undefined);

  const resumed = build({ ...archive, batches, series: [series] }).tracks[0];
  const [previous, current] = resumed.points.slice(-2);
  assert.equal(previous.segment, current.segment);
  assert.equal(resumed.delta, current.mean - previous.mean);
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
  assert.equal(gap.delta, undefined);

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
  assert.equal(track.delta, undefined);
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
  assert.ok(trend.discoveries.some(event => event.kind === "新阵容"));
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

test("the trend chart spans the same observed dates for the ten latest-ranked comps", () => {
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
  const top = selectTrendWindow(trend.tracks, "top", trend.days, "mean");
  assert.equal(top.tracks.length, 10);
  assert.deepEqual(top.tracks, trend.tracks.slice(0, 10));
  assert.deepEqual(top.days, trend.days);
  const jhin = top.tracks.find(t => t.name === "古典乐烬");
  assert.deepEqual(jhin.points.map(p => p.at), dates.map(date => date + "T15:00:00Z"));
  assert.equal(jhin.points[0].board.name, variants[0]);
  assert.equal(jhin.points.at(-1).board.name, variants[1]);
  assert.equal(jhin.points[0].mean, series[0].points[0].mean);
  assert.equal(jhin.points.at(-1).mean, series[1].points.at(-1).mean);
  for (const track of top.tracks) {
    assert.ok(track.points.some(p => p.at === top.days[0]));
    assert.equal(track.points.at(-1).at, top.days.at(-1));
  }
});

test("all equipped carries match their fee tiers, including seven-cost carries and ties within a tier", () => {
  const series = [{ ...classical, carryIds: ["jhin", "missing", "baron-nashor", "miss-fortune", "seraphine", "jhin"] }];
  const units = [...season.units, { id: "baron-nashor", cost: 7 }, { id: "miss-fortune", cost: 5 }, { id: "seraphine", cost: 2 }];
  const { tracks, days } = build({ ...archive, series }, { ...season, units });
  assert.equal(tracks[0].cost, 4);
  assert.equal(tracks[0].image, season.units[0].image);
  assert.deepEqual(tracks[0].costs, [2, 4, 5]);
  for (const cost of [2, 4, 5]) {
    assert.deepEqual(selectTrendWindow(tracks, `cost:${cost}`, days, "mean"), { tracks, days });
  }
  assert.deepEqual(selectTrendWindow(tracks, "cost:1", days, "strength"), { tracks: [], days });
  const many = Array.from({ length: 11 }, (_, i) => ({ ...tracks[0], id: `track-${i}` }));
  assert.deepEqual(selectTrendWindow(many, "cost:5", days, "strength"), { tracks: many, days });
});

test("late entries retain the six-day axis and qualify by latest strength, even with one day", () => {
  const days = Array.from({ length: 6 }, (_, i) => `2026-11-${21 + i}T12:00:00Z`);
  const track = (id, start, strength, end = days.length) => ({
    id, points: days.slice(start, end).map(at => ({ at, strength })),
  });
  const singleton = track("singleton", 5, 0.8);
  const recent = track("recent", 4, 0.6);
  const historic = Array.from({ length: 9 }, (_, index) => track("historic-" + index, 0, 0.5));
  const inactive = track("inactive", 0, 0.9, 5);
  assert.deepEqual(selectTrendWindow([singleton, recent, inactive, ...historic], "top", days, "strength"),
    { tracks: [singleton, recent, ...historic.slice(0, 8)], days });
  assert.deepEqual(selectTrendWindow([singleton], "top", days, "strength"), { tracks: [singleton], days });
});

test("strength uses fixed thresholds while daily shares count identical cluster bindings once", () => {
  const [batch] = archive.batches;
  const point = (clusterId, games, mean, winRate, topFourRate) => ({
    batchId: batch.id, clusterId, games, mean, winRate, topFourRate,
  });
  const lead = point("lead", 200, 4, .25, .5);
  const other = point("other", 100, 4.8, .1, .4);
  const series = [
    { ...classical, points: [lead] },
    { ...classical, id: "same-cluster", points: [lead] },
    { ...classical, id: "other", points: [other] },
    { ...classical, id: "unlinked", sectionId: "no-current-guide", points: [point("unlinked", 200, 4, .1, .5)] },
    { ...classical, id: "small-sample", points: [point("small", 99, 1, 1, 1)] },
  ];
  const trend = build({ ...archive, batches: [batch], series });
  const latest = id => trend.tracks.find(track => track.id === id)?.points[0];
  assert.equal(latest(classical.id).winShare, 50 / 80);
  assert.equal(latest(classical.id).top4Share, 100 / 240);
  assert.equal(latest("same-cluster").strength, latest(classical.id).strength);
  assert.ok(Math.abs(latest(classical.id).strength - .557001266865721) < 1e-12);
  assert.equal(latest("other").winShare, 10 / 80);
  assert.equal(latest("other").top4Share, 40 / 240);
  assert.ok(Math.abs(latest("other").strength - .077769841269841) < 1e-12);
  assert.equal(latest("small-sample"), undefined);
  assert.equal(latest("unlinked"), undefined);

  const [isolated] = build({ ...archive, batches: [batch], series: [{ ...classical, points: [lead] }] }).tracks;
  assert.equal(isolated.points[0].strength, latest(classical.id).strength);
  assert.equal(isolated.points[0].winShare, 1);
});

test("zero totals leave shares unavailable and strength stays bounded", () => {
  const [batch] = archive.batches;
  const sample = classical.points[0];
  const series = [{ ...classical, points: [{ ...sample, games: 100, mean: 2, winRate: 0, topFourRate: 0 }] }];
  const [point] = build({ ...archive, batches: [batch], series }).tracks[0].points;
  assert.equal(point.winShare, null);
  assert.equal(point.top4Share, null);
  assert.ok(Math.abs(point.strength - .451) < 1e-12);
  const [strong] = build({ ...archive, batches: [batch], series: [
    { ...classical, points: [{ ...sample, games: 100_000, mean: 2, winRate: .30, topFourRate: .75 }] },
  ] }).tracks[0].points;
  assert.ok(strong.strength <= 1 && Math.abs(strong.strength - 1) < 1e-12);
});

test("daily observations remain available beyond the previous 20-day chart limit", () => {
  const batches = Array.from({ length: 23 }, (_, i) => ({
    ...archive.batches[0], id: "day-" + i, capturedAt: new Date(Date.UTC(2026, 10, i + 1, 12)).toISOString(),
  }));
  const series = [{ ...classical, points: batches.map(batch => ({ ...classical.points[0], batchId: batch.id })) }];
  assert.deepEqual(build({ ...archive, batches, series }).days, batches.map(batch => batch.capturedAt));
});

test("strength rising and falling filters follow the four-observation delta threshold", () => {
  const days = ["2026-11-23T12:00:00Z", "2026-11-24T12:00:00Z", "2026-11-25T12:00:00Z", "2026-11-26T12:00:00Z"];
  const make = (id, values) => ({
    id, points: days.map((at, i) => ({ at, strength: values[i], mean: 4.2 })),
  });
  const rising = make("rising", [0.50, 0.58, 0.68, 0.80]);
  const flat = make("flat", [0.40, 0.41, 0.40, 0.41]);
  const falling = make("falling", [0.75, 0.60, 0.45, 0.35]);
  assert.deepEqual(selectTrendWindow([falling, flat, rising], "up", days, "strength").tracks.map(t => t.id), ["rising"]);
  assert.deepEqual(selectTrendWindow([falling, flat, rising], "down", days, "strength").tracks.map(t => t.id), ["falling"]);
  assert.deepEqual(selectTrendWindow([flat, falling, rising], "top", days, "strength").tracks.map(t => t.id), ["rising", "flat", "falling"]);
  const changed = { ...rising, points: rising.points.map((point, i) => ({ ...point, segment: i < 3 ? "prior" : "latest" })) };
  assert.deepEqual(selectTrendWindow([changed], "up", days, "strength").tracks, []);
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
