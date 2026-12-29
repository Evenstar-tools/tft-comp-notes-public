import { hasPriorityTopFour } from "../domain/recommendation-priority.ts";

const regions = {
  EUW1:"西欧服", EUN1:"北欧东欧服", NA1:"北美服", KR:"韩国", JP1:"日本", VN2:"越南", TW2:"台服", BR1:"巴西",
  SG2:"新加坡", OC1:"大洋洲", LA1:"拉美北", LA2:"拉美南", TR1:"土耳其", RU:"俄罗斯", ME1:"中东",
};
const fields = ["games","lobbies","playerCount"];
const count = n => n.toLocaleString("zh-CN");
const validMean = x => Number.isFinite(x) && x >= 1 && x <= 8;
const validRate = x => Number.isFinite(x) && x >= 0 && x <= 1;
const day = ms => Math.floor((ms + 8 * 3600000) / 86400000);
const pct = rate => (rate * 100).toFixed(1) + "%";

// Store only aggregate figures on an observation, outside the owner's editable document.
// A partial response cannot establish a breakdown by server.
export function scoutFacts(row) {
  const facts = {};
  for (const key of ["variant","original","core"]) {
    const value = row.stats?.[key];
    if (!value) continue;
    const {games,mean,top4} = value;
    if (!Number.isSafeInteger(games) || games < 0 || (games >= 100 && !validMean(mean)) ||
        (top4 != null && !validRate(top4))) throw Error("战绩数据无效");
    facts[key] = games < 100 ? {games} : {games,mean,top4:top4 ?? undefined};
  }
  // Only the collector compares every eligible same-level board. A missing
  // guide URL or a newly numbered cluster alone says nothing about coverage.
  const overlap = /^同级已收录棋盘最多重合 (\d+) 人/.exec(row.change ?? "");
  if (row.kind === "new" && !row.guideUrl && !facts.original && overlap &&
      Number.isInteger(row.level) && Number(overlap[1]) < row.level) {
    facts.coverage = {level:row.level,overlap:Number(overlap[1])};
  }
  if (row.regions !== undefined) {
    const parts = row.regions;
    if (row.truncated !== false || !Array.isArray(parts) || !parts.length || parts.length > Object.keys(regions).length ||
        parts.some(p => !p || typeof p.region !== "string" || !Object.hasOwn(regions,p.region) ||
          fields.some(k => !Number.isSafeInteger(p[k]) || p[k] <= 0 || p[k] > p.games) ||
          p.games > p.lobbies * 8 || p.games > p.playerCount * p.lobbies) ||
        new Set(parts.map(p => p.region)).size !== parts.length ||
        fields.some(k => !Number.isSafeInteger(row[k]) || parts.reduce((n,p) => n+p[k],0) !== row[k]) ||
        row.examples?.some(e => !parts.some(p => e.matchId.startsWith(p.region + "_"))))
      throw Error("区服复核不完整");
    facts.regions = parts.map(({region,games,lobbies,playerCount}) => ({region,games,lobbies,playerCount}));
  }
  return facts;
}

// Older receipts contain only formatted proof. Use it for context, never promote
// a rounded 60.0% or a sample count rounded up to the minimum.
function legacy(proof) {
  const facts = {};
  for (const line of proof.split("\n")) {
    const m = /^(?:[^·\n]+ · (?:\d+ 级)?(完整盘|原盘|宽核心)|体系 \d+) (?:· )?([\d,.]+)([KM]?) 场(?: · 均名 ([\d.]+))?(?: · 前四 ([\d.]+)%)? https:\/\/www\.metatft\.com\//.exec(line);
    if (!m) continue;
    const [,label,size,suffix,mean,rate] = m;
    const key = label === "原盘" ? "original" : label === "宽核心" ? "core" : label ? "variant" : "trend";
    const games = Math.round(Number(size.replaceAll(",","")) * (suffix === "M" ? 1e6 : suffix ? 1e3 : 1));
    if (Number.isSafeInteger(games) && games >= 0) facts[key] = {
      games, size:size+suffix, mean:validMean(+mean) ? +mean : undefined,
      top4:validRate(+rate/100) ? +rate/100 : undefined, rounded:true,
    };
  }
  return facts;
}

const metrics = (label,s) => [label+" "+(s.size ?? count(s.games))+" 场",
  validMean(s.mean) && "均名 "+s.mean.toFixed(2), validRate(s.top4) && "前四 "+pct(s.top4)].filter(Boolean).join(" · ");
const supported = s => s && s.games >= 100 && validMean(s.mean);
const priority = s => supported(s) && (!s.rounded || s.top4 > .60) && hasPriorityTopFour(s.games,s.top4) && s.mean < 4.50;

function conclusion(topic,raw,now) {
  const current = raw.filter(r => r && r.stamp <= now && day(now) - day(r.stamp) <= 1)
    .sort((a,b) => b.stamp-a.stamp);
  if (!current.length || topic.board || topic.status === "搁置") return;
  const latest = current[0], facts = latest.facts ?? legacy(latest.proof);
  const {variant,core,original,trend} = facts;
  const lines = [], at = latest.stamp;
  const result = (tag,headline,rank=0,strong=false) =>
    ({tag,headline,lines,at,priority:rank,high:strong});
  if (trend) {
    lines.push(metrics("国际服体系",trend));
    if (!topic.target) return result("查缺", "这套还没关联攻略，先核对站内有没有同一套打法。",1,priority(trend));
    return result("查变化","已有对应攻略，先看主力和装备变了什么。",1,priority(trend));
  }
  if (!variant) return;
  lines.push(metrics("完整盘",variant));
  // A separate recheck does not silently inherit a previous day's original or core.
  if (supported(original)) lines.push(metrics("原盘",original));
  if (supported(core)) lines.push(metrics("核心同场",core));
  const regional = (facts.regions ?? []).filter(r => r.playerCount >= 2 && r.lobbies >= 2)
    .sort((a,b) => b.playerCount-a.playerCount || b.lobbies-a.lobbies);
  if (regional.length) lines.push("宗师及以上 · "+regional.slice(0,3).map(r =>
    regions[r.region]+" "+r.playerCount+" 人、"+r.lobbies+" 桌").join(" / "));
  if (!topic.target && facts.coverage)
    lines.push("复核时同级攻略最多重合 "+facts.coverage.overlap+" 人");
  if (topic.status === "修正口径") return result("复核","先核对原攻略的统计条件，再决定是否改档。",4);
  const conditional = /高分 (\d+) 条里 (\d+) 条有([^\s，。]{2,12}纹章)/.exec(latest.judgement ?? "");
  if (conditional && conditional[1]===conditional[2]) {
    lines.push("高分样本 "+conditional[1]+" 条均有"+conditional[3]);
    return result("有条件","先查没有"+conditional[3]+"时能不能玩，暂不当常规阵容推荐。");
  }
  const scout = current.find(r => r.channel === "scout");
  const blocked = /核心同场均名未优于|需单验无转/.test(scout?.judgement ?? "");
  if ((supported(core) && core.mean >= 4.50) || blocked)
    return result("看过渡",supported(variant) && variant.mean < 4.50 ?
      "成型后表现好，开局别硬追。先查怎么过渡。" : "核心同场表现偏弱，继续观察。");
  if (!supported(variant)) return result("等样本","完整盘样本太少，先等更多对局。");
  if (variant.mean >= 4.50) return result("观察","这张完整盘均名偏低，先看其他补位。");
  const high = priority(core ?? variant);
  const advice = topic.advice?.trim().match(/^[^。！？<>\n]{4,65}[。！？]/u)?.[0];
  const rank = ["补充变阵","试写新阵"].includes(topic.status) ? 3 : 1;
  if (supported(original) && Math.abs(original.mean-variant.mean) >= .05) {
    const ahead = original.mean > variant.mean;
    const gap = Math.abs(original.mean - variant.mean).toFixed(2);
    if (!ahead) return result("保留原盘","变阵比原盘平均低 "+gap+" 名，先保留原盘。");
    return result("查变阵","变阵成型后比原盘平均高 "+gap+" 名。"+(advice ?? "先核对换人条件。"),rank,high);
  }
  if (topic.status === "补充变阵") return result(advice?"看条件":"补条件",advice ?? "补进原攻略，写清什么时候换人、换掉谁。",rank,high);
  if (!topic.target && regional[0]?.playerCount >= 10) {
    const r = regional[0];
    const seen = regions[r.region]+"已有 "+r.playerCount+" 位高分玩家用过，";
    const action = facts.coverage ? "复核时站内还缺这张 "+facts.coverage.level+" 级盘。" : "先查站内是否缺攻略。";
    return result("查缺",seen+action,rank,high);
  }
  if (!topic.target && facts.coverage && topic.status === "试写新阵")
    return result("查缺","同级攻略里还没这张完整盘，优先核实开局和转阵。",rank,high);
  if (topic.status === "试写新阵") return result("试写","先写开局要什么牌，什么时候该转走。",rank,high);
  if (high) return result("看前四",core ? "核心同场前四率高，优先核对进场条件。" :
    "成型盘前四率高，先看过渡能否站住。",rank,true);
  if (original && supported(original)) return result("沿用原盘","两套均名接近，换人写成备选即可。");
  return result("观察","先查过渡和进场条件，暂不单开攻略。");
}

// Keep raw evidence, matches and internal notes out of the list response.
export function prioritizeTopics(rows,build,now=Date.now()) {
  const scored = rows.map(({lastScout,lastExact,lastTrend,target,advice,...row}) => {
    const raw = [lastScout,lastExact,lastTrend].filter(Boolean).map(value => JSON.parse(value));
    const insight = row.build === build ? conclusion({...row,target,advice},raw,now) : undefined;
    return insight ? {...row,insight} : row;
  });
  return scored.sort((a,b) => (b.insight?.priority ?? 0) - (a.insight?.priority ?? 0)
    || Number(!!b.insight?.high) - Number(!!a.insight?.high));
}

// Pick a single example per change. The two windows overlap, so compare
// published totals; do not describe the difference as newly played games.
export function ownerBrief(market,build,topics,changed=[],now=Date.now()) {
  const entries = [], sections = new Set(changed);
  const fresh = at => Date.parse(at) <= now && day(now)-day(Date.parse(at)) <= 1;
  const valid = market && market.build === build && fresh(market.at);
  const best = (rows,metric) => rows.toSorted((a,b) =>
    Number(priority(b))-Number(priority(a)) || b[metric]-a[metric])[0];
  const add = (r,headline,lines,extra={}) => entries.push({headline,lines,at:Date.parse(r.at ?? market.at),
    rank:market.rank,version:market.version,high:!!priority(r),...extra});
  if (valid) {
    const open = r => !sections.has(r.section);
    const changedMain = best(market.variants.filter(r => open(r) && fresh(r.at)),"delta");
    if (changedMain) {
      const r = changedMain;
      const line = (title,mean,games,rate) => title+" · "+r.scope+" "+mean.toFixed(2)+" · "+count(games)+" 场"+
        (validRate(rate) ? " · 前四 "+pct(rate) : "");
      add(r,r.title+"的"+r.name+"比主线平均高 "+r.delta.toFixed(2)+" 名，复核是否换主线。",
        [line(r.name,r.mean,r.games,r.top4),line(r.mainTitle,r.was,r.prior,r.priorTop4)],
        {href:r.href,mainHref:r.mainHref});
      sections.add(r.section);
    }
    const increase = best(market.comparisons.filter(r => open(r) && r.gain > 0),"gain");
    if (increase) {
      const r=increase;
      add(r,r.name+"的前四率提高 "+r.gain.toFixed(1)+" 个百分点，优先复查攻略。",
        ["均名 "+r.was.toFixed(2)+" → "+r.mean.toFixed(2)+" · 前四 "+pct(r.top4)+" · "+count(r.prior)+" → "+count(r.games)+" 场"],
        {href:r.href,previousAt:Date.parse(r.previousAt)});
      sections.add(r.section);
    }
    const rising = best(market.comparisons.filter(r => open(r) && r.growth > 0),"growth");
    if (rising) {
      const r=rising;
      add(r,r.name+"出场增多，近 24 小时比上个窗口多 "+count(r.growth)+" 场。",
        [count(r.prior)+" → "+count(r.games)+" 场 · 均名 "+r.mean.toFixed(2)+" · 前四 "+pct(r.top4)],
        {href:r.href,previousAt:Date.parse(r.previousAt)});
    }
    const linked = r => topics.find(t => t.source === r.source && t.build === build);
    const gap = best(market.gaps.filter(r => {
      const t=linked(r);
      return supported(r) && validRate(r.top4) && (!t || !t.board && t.status==="继续观察" && t.insight?.tag==="查缺");
    }),"games");
    if (gap) {
      const owner = linked(gap);
      const peer = gap.compare && open(gap.compare) ? gap.compare : undefined;
      const check = peer ? "先和「"+peer.name+"」对照。" : "先核对站内有没有同一套打法。";
      add(gap,gap.name+"这组战绩还没关联攻略，"+check,
        [metrics("国际服近 24 小时",gap)],{uid:owner?.uid,href:peer?.href});
    }
  }
  const relevant = topics.filter(t => t.insight && t.build===build && !t.board &&
    t.status!=="搁置" && !entries.some(e => e.uid===t.uid) &&
    (t.insight.priority>=3 || t.insight.high || t.insight.tag==="查缺" || t.insight.tag==="查变阵"));
  const key = t => Number(t.insight.high)*4 + Number(t.insight.tag==="查缺")*2 + Number(t.insight.tag==="查变阵");
  for(const t of relevant.sort((a,b)=>key(b)-key(a)).slice(0,2)){
    const {headline,lines,at,high}=t.insight;
    entries.push({headline:t.title.replace(/ · .+$/,"")+" · "+headline,lines,at,high,uid:t.uid});
  }
  return entries.sort((a,b)=>Number(b.high)-Number(a.high));
}
