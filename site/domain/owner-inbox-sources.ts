import { formatGameCount } from "../lib/game-count.ts";
import { cleanTopic, topicStates } from "./owner-topics.ts";
import { rankLabel } from "./rank-scope.mjs";
import { representativeRoster } from "./trend-roster.ts";
import { akaliForms, usedPopulation } from "./team.ts";

export type InboxSource = {
  id: string; title: string; status: string; text: string; internal: string;
  proof: string; saved: string; roster: string[]; target: string; representativeIds?: string[];
  reason?: string; shelvedByOwner?: boolean;
};
type Config = { edition: string; build: string; names: Record<string, string> };
type Row = Record<string, unknown>;
const wrongVersion = "资料的赛季或构建号与当前版本不匹配。";
const str = (v: unknown) => typeof v === "string" ? v : "";
const numberId = (v: unknown) => typeof v === "number" ? String(v) : str(v);
const object = (v: unknown): v is Row => !!v && typeof v === "object" && !Array.isArray(v);
function check(ok: unknown, message = "资料格式不正确，请选择选题备份、研究记录或公开发现文件。"): asserts ok {
  if (!ok) throw Error(message);
}
function rows(v: unknown): Row[] {
  check(Array.isArray(v) && v.every(object));
  return v;
}
function date(v: unknown) {
  const s = str(v);
  check(/^\d{4}-\d\d-\d\d(?:[T ]\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(s) &&
    Number.isFinite(Date.parse(s.replace(" ", "T"))) && new Date(s.slice(0, 10)).toISOString().startsWith(s.slice(0, 10)),
    "缺少有效的资料时间。");
  return s;
}
function guide(v: unknown) {
  return /^(?:https:\/\/tftnotes\.com)?(\/guides\/[\w-]+(?:\?team=[\w-]+)?)(?:&rum_ignore=1)?$/.exec(str(v))?.[1] ?? "";
}

// Public match and filter links only. Never copy an API URL, a profile, or arbitrary query parameters.
function meta(v: unknown, patch = "") {
  const link = str(v);
  if (!/^https:\/\/www\.metatft\.com\/[^\s\\<>"#]+$/.test(link)) return "";
  const { pathname, searchParams: q } = new URL(link);
  if (/^\/player\/[a-z0-9]+\/[^/]+$/i.test(pathname))
    return [...q].length === 1 && /^[a-z0-9]+_\d+$/i.test(q.get("match") ?? "") ? link : "";
  if (!["/explorer", "/comps"].includes(pathname) || q.has("queue") && q.get("queue") !== "1100") return "";
  if (patch && (q.has("patch") && q.get("patch")! + (q.get("b_patch") ?? "") !== patch ||
    q.has("set") && q.get("set") !== "TFTSet" + patch.split(".")[0])) return "";
  for (const key of q.keys()) {
    if (!/^(set|tab|queue|patch|b_patch|days|rank|unit|level|trait|item|duplicate_unit_count|emblem_count|3_star_count)$/.test(key)) return "";
  }
  return link;
}

// Legacy keys contain candidate IDs, sometimes followed by all IDs of the original board.
// Only a complete, labelled roster can disambiguate those keys. Never infer units from carry/core IDs.
function roster(row: Row, names: Config["names"]): string[] {
  const sample = /^(\d{1,2})\s*级样板[ \t　]+(.+)$/m.exec(str(row.proof));
  const level = row.level ?? (sample ? Number(sample[1]) : undefined);
  const labels = row.roster ?? sample?.[2].split("、").map(name => name.trim()) ?? row.rosterIds;
  if (!Array.isArray(labels) || !labels.length || labels.length > 10 || !labels.every(v => str(v))) return [];
  const matches = (id: string, i: number) => Object.hasOwn(names, id) &&
    [id, names[id], names[id].split(" · ")[0]].includes(labels[i]);
  const key = str(row.id).replace(/^(players|follow)\./, "").split(".");
  const hint = key.slice(0, labels.length);
  let ids: string[];
  if (Array.isArray(row.rosterIds)) ids = row.rosterIds.map(str);
  else if ((key.length === labels.length || key.length === 2 * labels.length) && hint.every(matches)) ids = hint;
  else ids = labels.map(label => {
    if (Object.hasOwn(names, label)) return label;
    const exact = Object.keys(names).filter(id => names[id] === label);
    return exact.length === 1 ? exact[0] : "";
  });
  if (ids.length !== labels.length || !ids.every(matches) || new Set(ids).size !== ids.length ||
      akaliForms.every(id => ids.includes(id))) return [];
  const population = usedPopulation(ids.map(unitId => ({ unitId })));
  return population <= 10 && (level === undefined || level === population) ? ids : [];
}

function draft(row: Row, names: Config["names"]): InboxSource {
  const { text = "", internal = "", proof = "", status } = row;
  check(typeof text === "string" && typeof internal === "string" && typeof proof === "string" && proof.length <= 12000);
  const links = proof.match(/https?:\/\/\S+/gi) ?? [];
  return {
    id: str(row.id), title: str(row.title), status: str(status), text, internal, saved: date(row.saved),
    target: guide(row.target) || links.map(guide).find(Boolean) || "", roster: roster(row, names),
    proof: proof.replace(/https?:\/\/\S+/gi, link => guide(link) ? link : meta(link)),
  };
}

function sample(label: string, source: unknown, patch: string, tab?: "comps" | "units") {
  if (!object(source)) return "";
  const { games, mean } = source, link = meta(source.url, patch);
  if (!link || typeof games !== "number" || !Number.isSafeInteger(games) || games < 0) return "";
  if (tab) {
    const { pathname, searchParams } = new URL(link);
    if (pathname !== "/explorer" || searchParams.get("tab") !== tab || searchParams.has("level") !== (tab === "comps")) return "";
  }
  const average = games >= 100 && typeof mean === "number" && mean >= 1 && mean <= 8 ? " · 均名 " + mean.toFixed(2) : "";
  const rate = source.top4 ?? source.topFourRate;
  const top = average && typeof rate === "number" && rate >= 0 && rate <= 1 ? " · 前四 " + (rate * 100).toFixed(1) + "%" : "";
  return label + " " + formatGameCount(games) + " 场" + average + top + " " + link;
}

function annotation(label: unknown) {
  return str(label).replace(/https?:\/\/\S+|[\r\n]/gi,"").trim().slice(0,120);
}

function discovery(row: Row, data: Row, names: Config["names"]): InboxSource {
  const patch = str(data.patch), units = roster(row, names);
  const saved = date(row.batchAt ?? data.studyAt ?? data.asOf);
  const seen = row.detectionScope === "高分玩家宽核心" ? "高分玩家宽核心" : "完整盘";
  const removed = Array.isArray(row.out) ? row.out.map(annotation).filter(Boolean) : [];
  const added = Array.isArray(row.into) ? row.into.map(annotation).filter(Boolean) : [];
  const swap = removed.length && added.length ? "下"+removed.join("、")+"，上"+added.join("、") : "";
  const traits = rows(row.traitChanges??[]).filter(t=>t.name&&Number.isSafeInteger(t.before)&&Number.isSafeInteger(t.after))
    .map(t=>annotation(t.name)+" "+t.before+" → "+t.after);
  const evidence = [
    row.firstDetected && patch + " · 首次发现 " + date(row.firstDetected),
    row.firstSeen && seen + "最早战绩 " + date(row.firstSeen),
    units.length && "完整盘名单　" + units.map(id => names[id]).join("、"),
    annotation(row.change) || swap,
    traits.length && "天然羁绊 · "+traits.join("、"),
  ];
  const players = row.playerEvidence;
  if (object(players) && typeof players.games === "number" && typeof players.exactGames === "number") {
    evidence.push("高分玩家样本 · 宽核心 " + formatGameCount(players.games) + " 席 · 完整盘 " + formatGameCount(players.exactGames) + " 席");
  }
  const stats = row.stats ? [row.stats] : rows(row.tiers ?? []);
  const links: string[] = [];
  for (const tier of stats) {
    check(object(tier));
    const scope = object(data.scope) ? data.scope : {};
    const rank = str(tier.label).replace(/https?:\/\/\S+/gi, "") || (scope.rank ? rankLabel(str(scope.rank)) : "公开战绩");
    links.push(sample(rank + " · 完整盘", tier.variant, patch, "comps"), sample(rank + " · 原盘", tier.original, patch, "comps"),
      sample(rank + " · 宽核心", tier.core, patch, "units"));
  }
  for (const example of rows(row.examples ?? []).slice(0, 3)) {
    const link = meta(example.url, patch);
    if (!link) continue;
    const place = typeof example.placement === "number" && Number.isInteger(example.placement) &&
      example.placement >= 1 && example.placement <= 8 ? "第"+example.placement+"名" : "";
    links.push([annotation(example.name)||"对局",annotation(example.rank),place,
      example.at && date(example.at),link].filter(Boolean).join(" "));
  }
  const source = meta(row.source, patch);
  if (source) links.push("近期对局 " + source);
  check(links.some(Boolean), "缺少有效的 MetaTFT 证据链接。");
  const proof = [...evidence, ...links].filter(Boolean).join("\n");
  return {
    id: str(row.id), title: str(row.title) || str(row.name), status: topicStates[0], text: "", saved,
    internal: [str(row.verdict), str(row.note),...Array.isArray(row.risks)?row.risks.map(annotation).slice(0,4):[]]
      .filter(Boolean).join("\n"), proof, roster: units, target: guide(row.guideUrl),
  };
}

type TrendSource = InboxSource & { facts?: { representativeIds?: string[]; trend: { games: number; mean: number; top4: number } } };
function trends(data: Row, config: Config, allRecent = false): TrendSource[] {
  // This archive spans patches. The top-level build is the initial one, not the active batch.
  const edition = str(data.seasonId).match(/^s\d+-(?:live|pbe)(?=-|$)/)?.[0];
  check(data.version === 1 && edition === config.edition && edition.endsWith("-live") && data.scope === "international" &&
    ["RANKED", "RANKED_TFT", "1100"].includes(str(data.queue)), wrongVersion);
  const batches = rows(data.batches).filter(b => b.build === config.build)
    .sort((a, b) => Date.parse(date(b.capturedAt)) - Date.parse(date(a.capturedAt)));
  check(batches.length, wrongVersion);
  const events = rows(data.discoveries).filter(e => e.kind === "new" || e.kind === "change");
  const latest = batches[0];
  const cohort = batches.filter(b => b.patch === latest.patch && b.model === latest.model && b.rank === latest.rank &&
    b.windowDays === latest.windowDays);
  const recent = cohort.filter(b => Date.parse(date(latest.capturedAt)) - Date.parse(date(b.capturedAt)) < 7 * 86400000);
  const active = recent.filter(b => events.some(e => e.batchId === b.id));
  // The manual picker shows one batch. A catch-up after downtime must not drop
  // intervening discoveries. Each item retains its own observation time.
  const selected = allRecent ? active : active.slice(0,1);
  return selected.flatMap(batch => {
    const saved = date(batch.capturedAt), patch = str(batch.patch), rank = str(batch.rank);
    check(edition === "s" + patch.split(".")[0] + "-live" && (!data.set || data.set === "TFTSet" + patch.split(".")[0]), wrongVersion);
    check(/^\d+$/.test(numberId(batch.model)) && str(batch.id));
    const url = meta(batch.sourceUrl ?? data.sourceUrl, patch);
    check(url, "缺少有效的 MetaTFT 趋势链接。");
    const source = new URL(url);
    if (str(batch.statsUrl).startsWith("https://api-hc.metatft.com/tft-comps-api/comps_stats?")) {
      const q = new URL(str(batch.statsUrl)).searchParams;
      for (const name of ["queue", "patch", "b_patch", "days", "rank"]) if (q.has(name)) source.searchParams.set(name, q.get(name)!);
    }
    return events.filter(e => e.batchId === batch.id).map(e => {
      const cluster = numberId(e.clusterId);
      check(/^\d+$/.test(cluster) && str(e.name));
      const id = ["trend", batch.model, cluster, e.kind].join(".");
      const first = cohort.findLast(b => events.some(x => x.batchId === b.id && numberId(x.clusterId) === cluster && x.kind === e.kind));
      const line = sample("体系 " + cluster, { games: e.games, mean: e.mean, topFourRate: e.topFourRate, url: source.href }, patch);
      check(line, "趋势的版本、战绩或来源不正确。");
      // The manager's board picker resolves both published slugs and stable section / board IDs.
      const { games, mean, topFourRate } = e;
      const representativeIds = representativeRoster(e.representativeIds, e.carryIds, id => Object.hasOwn(config.names, id));
      const facts = allRecent && typeof games === "number" && games >= 100 &&
        typeof mean === "number" && mean >= 1 && mean <= 8 &&
        typeof topFourRate === "number" && topFourRate >= 0 && topFourRate <= 1
        ? { trend: { games, mean, top4: topFourRate }, ...(representativeIds && { representativeIds }) } : undefined;
      const target = guide(e.href) || guide("/guides/" + str(e.sectionId) + "?team=" + str(e.teamId));
      return {
        id, title: (e.kind === "new" ? "待核线索 · " : "打法变化 · ") + str(e.name),
        status: topicStates[0], text: "", internal: str(e.reason), saved, target, roster: [], facts, representativeIds,
        proof: [patch + " · 近期首次发现 " + date(first?.capturedAt), "本批 " + saved + (rank ? " · " + rankLabel(rank) : ""), line].join("\n"),
      };
    });
  });
}

export function recentTrendTopics(raw: unknown, config: Config, latestId: string): TrendSource[] {
  check(object(raw));
  const selected=rows(raw.batches).find(b=>b.id===latestId&&b.build===config.build);
  check(selected,wrongVersion);
  const batches=rows(raw.batches).filter(b=>b.build===config.build&&b.patch===selected.patch&&
    b.model===selected.model&&b.rank===selected.rank&&b.windowDays===selected.windowDays&&
    Date.parse(date(b.capturedAt))<=Date.parse(date(selected.capturedAt)));
  const unique=new Map<string,TrendSource>();
  for(const item of trends({...raw,batches},config,true)){
    const key = item.id + "|" + item.saved;
    if (!unique.has(key)) unique.set(key,{...cleanTopic(item,config.names),facts:item.facts});
  }
  return [...unique.values()];
}

// A saved report is a self-contained HTML file. Read only its embedded JSON;
// never instantiate a DOM, run report scripts or request its external assets.
export function readInboxFile(input: string): unknown {
  const value = input.trimStart();
  if (value.startsWith("<")) {
    const marker = '<script type="application/json" id="records">';
    const start = value.indexOf(marker), end = value.indexOf("</script>",start + marker.length);
    check(start >= 0 && end > start, "未找到早报记录，请选择原始早报或 JSON 备份。");
    input = value.slice(start + marker.length,end);
  }
  try { return JSON.parse(input.trimStart()); }
  catch { throw Error("资料解析失败，请选择原始早报或 JSON 备份。"); }
}

export function inboxSources(raw: unknown, config: Config): InboxSource[] {
  check(object(raw));
  const result = new Map<string, InboxSource>();
  function add(source: InboxSource) {
    check(!/[\x00-\x1f\x7f-\x9f]/.test(source.id), "选题编号含控制符。");
    const item = cleanTopic(source, config.names);
    if (!result.has(item.id)) result.set(item.id, item);
  }
  if ("entries" in raw) {
    check(raw.key === "tft-insights-" + config.edition + "-" + config.build, wrongVersion);
    for (const item of rows(raw.entries)) add(draft(item, config.names));
  } else if ("discoveries" in raw) {
    for (const source of trends(raw, config)) {
      if (result.has(source.id)) continue;
      add(source);
      if (source.representativeIds) result.get(source.id)!.representativeIds = source.representativeIds;
    }
  } else {
    const full = "suggestions" in raw || "studies" in raw;
    check(full || "results" in raw);
    const season = /^s(\d+)-live$/.exec(config.edition)?.[1];
    check(raw.build === config.build && season && /^\d+\.\d+[a-z]*$/i.test(str(raw.patch)) &&
      str(raw.patch).startsWith(season + ".") && (!full && !raw.edition || raw.edition === config.edition) &&
      (!raw.seasonId || raw.seasonId === config.edition), wrongVersion);
    if (object(raw.scope)) check(raw.scope.queue === "1100" &&
      str(raw.scope.patch) + str(raw.scope.b_patch) === raw.patch, wrongVersion);
    if (full) for (const item of rows(raw.suggestions ?? [])) add(draft(item, config.names));
    for (const item of rows(full ? raw.studies : raw.results)) {
      if (item.kind === "known" || result.has(str(item.id))) continue;
      check(item.kind === "new" || item.kind === "variant");
      add(discovery(item, raw, config.names));
    }
  }
  return [...result.values()];
}
