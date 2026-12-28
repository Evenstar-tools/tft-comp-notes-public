// Owner-only, reads committed public data. No DB connection or private editor state.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { patchReferences } from "../data/patch-notes.ts";
import { currentFamilyBatch, familyBoardIds, guideFamilyRows } from "../domain/guide-family-stats.ts";
import { day, hour, measuredSample, patchComparisons, verifiedDay } from "../domain/patch-impact.ts";
import { normalizeRank } from "../domain/rank-scope.mjs";
import { sameEdition } from "../domain/version-updates.ts";

const siteDir = fileURLToPath(new URL("../", import.meta.url));
const local = key => JSON.parse(readFileSync(new URL("../data/" + key + ".json", import.meta.url), "utf8"));
const git = (...args) => execFileSync("git", args, { cwd: siteDir, encoding: "utf8", maxBuffer: 8e6, stdio:["ignore","pipe","pipe"] });
const cut = b => Date.parse(b.windowEnd ?? b.capturedAt);
const live = (history, patch) => history.version === 1 && history.scope === "international" &&
  ["RANKED","RANKED_TFT","1100"].includes(history.queue) && patch.queue === "1100" && sameEdition(history.seasonId, patch.seasonId);
function days(history, patch) {
  if (!live(history, patch)) return [];
  const rank = normalizeRank(patch.tierFilter);
  return history.batches.filter(b => b.build === patch.build && b.patch === patch.label &&
    Date.parse(b.effectiveAt) === Date.parse(patch.effectiveAt) && verifiedDay(b, rank)).sort((a,b) => cut(a) - cut(b));
}
const key = e => JSON.stringify([e.sectionId, e.teamId ?? null]);
const group = (family, entry) => family.rows.filter(b => !b.trendOnly && b.sectionId === entry.sectionId &&
  familyBoardIds(b).includes(entry.teamId) && !(family.isolatedBindings ?? []).some(i => String(i.clusterId) === String(b.clusterId)));
const stamp = s => Date.parse(s);
const frozen = (list, fam, patch, at) => list?.build === patch.build && list.seasonId === patch.seasonId &&
  stamp(list.reviewedAt) >= stamp(patch.effectiveAt) && stamp(list.reviewedAt) <= stamp(at) &&
  stamp(fam.updatedAt) <= stamp(at) && !fam.spansBuilds && sameEdition(fam.seasonId, patch.seasonId) &&
  currentFamilyBatch(fam, fam.seasonId, patch);

// A forecast is frozen at its Git commit, not the editorial reviewedAt, which is often unchanged.
// Adopt only the binding present then. The latest mapping must not select historical winners.
export function scoreSnapshot(history, patch, list, fam, at) {
  if (!frozen(list, fam, patch, at)) return;
  const time = stamp(at);
  const batches = days(history, patch).filter(b => b.model === fam.model && cut(b) >= time + day);
  const target = n => batches.find(b => cut(b) >= time + n * day && cut(b) < time + n * day + 12 * hour);
  const next = target(1), third = target(3);
  if (!next && !third) return;
  const scored = [], exclusions = [], used = new Set();
  for (const entry of list.entries) {
    const base = {sectionId:entry.sectionId, teamId: entry.teamId, status:entry.status};
    const exclude = reason => exclusions.push({...base, reason});
    if (!entry.teamId || !["recommended","conditional"].includes(entry.status)) {
      exclude("未列为推荐或条件阵容");
      continue;
    }
    const options = group(fam, entry);
    if (options.length !== 1) { exclude(options.length ? "多重绑定" : "无独立同口径分组"); continue; }
    const row = options[0], cluster = String(row.clusterId);
    if (used.has(cluster)) { exclude("分组重复"); continue; }
    const tracks = history.series.filter(s => key(s) === key(row));
    if (tracks.length !== 1) { exclude("无唯一趋势序列"); continue; }
    const points = new Map(tracks[0].points.map(p => [p.batchId, p]));
    const read = batch => {
      if (!batch || String(points.get(batch.id)?.clusterId) !== cluster) return;
      return measuredSample(batch, points.get(batch.id));
    };
    const d1 = read(next), d3 = read(third);
    if (!d1 && !d3) { exclude("无对应单日或样本不足"); continue; }
    used.add(cluster);
    scored.push({...base, title:row.name, cluster, d1, d3});
  }
  return {at, reviewedAt:list.reviewedAt, patch:patch.label, total:list.entries.length, scored, exclusions};
}

function backtest(history, patch) {
  const archive = [], issues = [];
  try {
    const records = git("log", "-30", "--first-parent", "--format=%cI %H", "--", "data/patch-recommendations.json").trim();
    for (const line of records.split(/\r?\n/).filter(Boolean)) {
      const [at, commit] = line.split(" ");
      if (stamp(at) < stamp(patch.effectiveAt)) break;
      try {
        const from = name => JSON.parse(git("show", commit + ":site/data/" + name + ".json"));
        const then = from("current-patch");
        if (then.build !== patch.build || then.label !== patch.label || normalizeRank(then.tierFilter) !== normalizeRank(patch.tierFilter)) continue;
        const sample = scoreSnapshot(history, then, from("patch-recommendations"), from("guide-family-stats"), at);
        if (sample) archive.push(sample);
      } catch { issues.push(at + " 当日文件不全"); }
    }
  } catch { issues.push("本地缺少 Git 历史"); }
  const decisions = new Set();
  for (const run of [...archive].reverse()) {
    for (const row of run.scored) {
      const identity = JSON.stringify([run.reviewedAt, key(row), row.status, row.cluster]);
      row.repeated = decisions.has(identity);
      decisions.add(identity);
    }
  }
  return {archive, issues};
}

export function direction(row, expected) {
  if (!row || !["buff","nerf"].includes(expected)) return "未判定";
  const delta = row.latest.mean - row.before.mean;
  if (Math.abs(delta) < 0.05 - 1e-10) return "变化小";
  return (expected === "nerf" ? delta > 0 : delta < 0) ? "方向一致" : "与预期相反";
}

// Two comparable full-day moves against a third, non-overlapping day merit a read, not a rewrite.
export function decline(series, batches, binding) {
  const newest = batches.at(-1);
  if (!newest || !series) return;
  const baseline = n => batches.findLast(b => cut(b) <= cut(newest) - n * day && cut(b) > cut(newest) - n * day - 12 * hour);
  const middle = baseline(1);
  if (!middle) return;
  const initial = batches.findLast(b => cut(b) <= cut(middle) - day && cut(b) > cut(middle) - day - 12 * hour);
  if (!initial) return;
  const samples = [initial, middle, newest].map(b => measuredSample(b, series.points.find(p =>
    b.id === p.batchId && String(p.clusterId) === String(binding.clusterId))));
  if (samples.some(s => !s || s.games < 500)) return;
  if (samples.slice(1).every(s => s.mean - samples[0].mean >= 0.15 - 1e-10 && s.topFourRate <= samples[0].topFourRate - 0.03 + 1e-10)) return samples;
}

const absolute = path => {
  const url = new URL(path,"https://tftnotes.com");
  url.searchParams.set("rum_ignore","1");
  return url.href;
};
async function report() {
  const {loadSite} = await import("./notes/site.mjs");
  const {guideDetail} = await import("./notes/queries.mjs");
  const site = await loadSite();
  const {currentPatch:patch, familyStats:fam, placement} = site.data, history = local("comp-trends");
  const active = currentFamilyBatch(fam,site.season.id,patch);
  const reference = patchReferences.find(p => p.build === patch.build && p.id === patch.updateId);
  const curated = site.mod.patchRecommendations.currentPatchRecommendations(site.live);
  const changes = reference?.impacts ?? [];
  const objects = Object.values(reference?.groups ?? {}).flat().filter(e => e.unit);
  const batches = days(history,patch).filter(b => b.model === fam.model);
  const review = [], movements = [];
  const suggestions = active && placement.build === patch.build ?
    site.mod.mainSuggestions.guideMainSuggestions(site.live, fam, placement, patch, curated?.reviewedRollingPatch) : [];
  const comparisons = active ? patchComparisons(history,patch) : [];
  const entries = new Set();
  for (const section of site.live.sections) {
    const teams = site.mod.documentFlow.sectionTeams(section);
    if (!teams.length || (section.gameData ?? site.live.season).id !== site.season.id || entries.has(section.id)) continue;
    const guide = guideDetail(site,section.id);
    if (!guide || guide.sectionId !== section.id) continue;
    entries.add(section.id);
    const sectionId = section.id, issues = [];
    const visible = new Map(guide.boards.map(t => [t.teamId, t]));
    const primary = teams.find(t => t.id === guide.primaryTeamId);
    const boards = teams.filter(t=>visible.has(t.id)).map(t => ({
      id:t.id, name:t.name, units:t.pieces.map(p => p.unitId),
      stage:site.mod.reading.guideBoardKind(section,t,primary) === "过渡",
      url:absolute(visible.get(t.id).path),
      carries:site.mod.reading.guideRoster(t, site.season, site.mod.reading.readingNotes(section,t,site.season).roles)
        .filter(p => p.role === "主C" || p.role === "主输出").map(p => p.unit.id),
    }));
    if (!boards.length) continue;
    const rows = !active ? [] : guideFamilyRows(fam, site.season.id, sectionId, teams, {includeTrendOnly:true})
      .filter(({stat}) => !(fam.isolatedBindings ?? []).some(i => String(stat.clusterId) === String(i.clusterId)));
    const refs = changes.filter(e => e.sectionId === sectionId);
    const subjects = objects.filter(o => boards.some(b => b.units.includes(o.unit))).map(o => o.name);
    const names = new Set([section.title,guide.title,...guide.systems.map(s => s.title)]);
    for (const isolated of fam.isolatedBindings ?? []) {
      if (active && names.has(isolated.guide)) issues.push({type:"分组", text:isolated.reason + "，核对主 C 和挂件后再绑定。"});
    }
    for (const {stat} of rows) {
      const trend = history.series.find(s => key(s) === key(stat));
      const seq = decline(trend, batches, stat);
      if (seq) issues.push({type:"波动",text:stat.name + " 连续两期低于基准日，均名 " + seq.map(p => p.mean.toFixed(2)).join(" → ") + "。只复核进场建议。"});
      const comp = comparisons.find(c => key(c) === key(stat) && c.clusterId === String(stat.clusterId));
      if (comp && (!stat.teamId || visible.has(stat.teamId)) && !movements.some(m => m.clusterId === comp.clusterId)) {
        const expected = refs.find(c => !c.teamId || c.teamId === stat.teamId);
        const board = guide.boards.find(b => b.teamId === stat.teamId);
        const bound = boards.find(b => b.id === stat.teamId);
        movements.push({...comp, name:stat.name, url:absolute(board?.path ?? guide.path), expected:expected?.direction,
          note:expected?.note, subjects:objects.filter(o => bound?.units.includes(o.unit)).map(o => o.name), outcome:direction(comp,expected?.direction), trendOnly:!!stat.trendOnly});
      }
    }
    const suggest = suggestions.find(x => x.sectionId === sectionId);
    if (suggest && visible.has(suggest.candidate.id)) issues.push({type:"换盘",text:suggest.main.title + " 与 " + suggest.candidate.title +
      (suggest.reason === "missing" ? " 的统计条件不同，先对齐再考虑换盘。" : " 有同门替代线索，核对成本和前置条件。"),
      url:absolute(suggest.candidate.href)});
    if (refs.length) issues.push({type:"补丁",text:refs.map(e => e.note).join(" ")});
    review.push({sectionId,title:guide.title,url:absolute(guide.path),boards,subjects,systems:guide.systems.length,
      native:rows.length, hero:rows.some(({stat}) => stat.heroAugment),issues});
  }
  const impacts = changes.map(effect => ({...effect, outcome: movements.find(m => m.sectionId === effect.sectionId &&
    (!effect.teamId || effect.teamId === m.teamId))?.outcome ?? "缺少可比窗口"}));
  return {patch:patch.label,build:patch.build,effectiveAt:patch.effectiveAt,source:patch.sourceUrl,reference:reference?.title,
    review,movements,impacts,active,asOf:batches.at(-1)?.capturedAt, isolated: active ? fam.isolatedBindings : [],
    backtest:backtest(history,patch)};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(JSON.stringify(await report()));
}
