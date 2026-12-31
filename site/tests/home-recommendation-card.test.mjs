import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire, registerHooks } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import * as overview from "../domain/comp-overview.ts";
import * as reading from "../domain/guide-reading.ts";
import * as stats from "../domain/guide-family-stats.ts";
import * as priority from "../domain/recommendation-priority.ts";
import * as search from "../domain/guide-search.ts";
import { guideBoardSearchAliases } from "../domain/guide-slugs.ts";
import * as time from "../lib/beijing-time.ts";
import * as gameCount from "../lib/game-count.ts";
import * as position from "../lib/home-position.ts";
import * as utils from "../lib/utils.ts";
import * as rankScope from "../domain/rank-scope.mjs";

const require = createRequire(import.meta.url);
const resolver = registerHooks({
  resolve(id, context, next) {
    return next(/^\.\.?\/[^.]+$/.test(id) ? id + ".ts" : id, context);
  },
});
const ownerContent = await import("../domain/owner-content.ts").finally(() => resolver.deregister());
const imports = new Map([
  ["@/data", { itemMap: new Map([["bow", { name: "反曲之弓" }], ["vest", { name: "锁子甲" }]]) }],
  ["./ItemIcon", { ItemIcon: ({ item }) => createElement("img", { alt: item.name }) }],
  ["@/domain/guide-reading", reading], ["@/domain/guide-family-stats", stats],
  ["@/domain/owner-content", ownerContent],
  ["@/domain/recommendation-priority", priority],
  ["@/domain/comp-overview", overview],
  ["@/domain/rank-scope.mjs", rankScope],
  ["./GameIconImage", { GameIconImage: ({ compact, defer, ...props }) => createElement("img", props) }],
  ["@/lib/beijing-time", time], ["@/lib/game-count", gameCount], ["@/lib/home-position", position],
  ["@/lib/utils", utils],
  ["@/domain/guide-search", search], ["./recommendation-board-picker.css", {}],
  ["@/domain/guide-equipment-conditions", {}], ["./GuideEquipmentConditions", {}],
  ["./OwnerPageEditor", { OwnerInlineEdit: ({ label }) => createElement("button", { "aria-label": label }) }],
]);
function loadComponent(name) {
  const source = readFileSync(new URL(`../components/${name}.tsx`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX } });
  const exports = {};
  new Function("require", "exports", outputText)(id => imports.get(id) ?? require(id), exports);
  return exports;
}
imports.set("./RecommendationSort", loadComponent("RecommendationSort"));
imports.set("./RecommendationGuidePicker", loadComponent("RecommendationGuidePicker"));
imports.set("./ui/popover", loadComponent("ui/popover"));
imports.set("./GuideFeatureBadges", loadComponent("GuideFeatureBadges"));
imports.set("./TrendBadge", loadComponent("TrendBadge"));
const { PatchRecommendationList, RecommendationSample } = loadComponent("PatchRecommendationList");
const { reorderRecommendation, RecommendationPlacement, changeRecommendationVisibility } = loadComponent("RecommendationPlacement");

test("feature labels and descriptions use the same format with or without a holder", () => {
  const { guideFeatureText } = imports.get("./GuideFeatureBadges");
  for (const [name, holderName, conditions] of [
    ["天才转", "阿木木", "「天才转」阿木木"],
    ["光蓝霸服", "伊泽瑞尔", "「光蓝霸服」伊泽瑞尔"],
    ["秘银黎明", "赛娜", "「秘银黎明」赛娜"],
    ["高级贷款", undefined, "「高级贷款」"],
  ]) {
    assert.deepEqual(guideFeatureText({ name, holderName, mean: 3.66, games: 36719, winRate: 0.276 }), {
      label: `${name} 3.66`, description: `${conditions} · 36.7K 场 · 登顶 27.6%`,
    });
  }
});

test("searching a phase or an alias still selects the whole guide's eight-level main board", () => {
  const { matchingRecommendationGuides } = imports.get("./RecommendationGuidePicker");
  const { sections } = JSON.parse(readFileSync(new URL("../data/public-preview.json", import.meta.url), "utf8"));
  const guide = sections.find(section => section.id === "juggernaut-taliyah");
  const main = guide.teams.find(board => board.id === guide.primaryTeamId);
  assert.equal(main.pieces.length, 8);
  assert.equal(reading.guidePlaystyle(guide), "84");
  const stages = guide.stageTeamIds.map(id => guide.teams.find(board => board.id === id));
  assert.deepEqual(stages.map(board => board.name), ["九级 · 双法吸血鬼", "九级 · 四大触", "九级 · 吸血鬼后排"]);
  assert.ok(stages.every(board => board.pieces.length === 9));

  const choices = guide.teams.map(board => ({
    sectionId: guide.id, teamId: board.id, title: guide.title, boardTitle: board.name, defaultGroup: "fast8",
    names: [guide.title, board.name, ...guideBoardSearchAliases(guide.id, board.id)].map(search.guideSearchKey),
  }));
  const [entry] = choices;
  for (const query of ["", "主宰", "岩雀主宰", "岩雀 双法吸血鬼", "四大触岩雀", "岩雀大触", "塔莉垭大触"]) {
    assert.deepEqual(matchingRecommendationGuides(choices, query), [entry]);
  }
});

test("管理站从卡片直接调整当前变阵，新增仍按整篇攻略选择主阵", () => {
  const main = { sectionId: "guide", teamId: "main", title: "岩雀", boardTitle: "八级成型", defaultGroup: "fast8", group: "fast8", names: ["岩雀"] };
  const variant = { ...main, teamId: "variant", boardTitle: "九级 · 四大触", group: "featured", automaticTier: "S" };
  const rows = [{ sectionId: "guide", teamId: "variant", group: "featured", override: "include", position: 1 }];
  const render = (initialTeam, manage = true) => renderToStaticMarkup(createElement(RecommendationPlacement, {
    manage, initialTeam, choices: [main, variant], rows, project: () => [variant],
  }));
  const editing = render("variant");
  assert.match(editing, /九级 · 四大触/);
  assert.match(editing, /<option value="featured" selected="">/);
  assert.match(editing, /组内位置.*第 1 位/);
  assert.match(editing, /<option value="" selected="">自动（S）<\/option>/);
  assert.doesNotMatch(editing, /无评级/);
  assert.match(editing, /移出本版推荐/);
  assert.doesNotMatch(editing, /搜索全部攻略|八级成型/);
  const adding = render();
  assert.match(adding, /搜索全部攻略.*八级成型/);
  assert.doesNotMatch(adding, /九级 · 四大触|移出本版推荐|推荐分组/);
  assert.match(render("variant", false), /搜索全部攻略.*推荐分组/);
  rows[0].tier = "A+";
  assert.match(render("variant"), /<option value="">自动（S）<\/option>.*<option value="A\+" selected="">A\+<\/option>/);
});

test("移出和恢复自动仅作用于当前盘，保留站主手改和主动留空", () => {
  const sibling = { sectionId: "guide", teamId: "main", override: "include", position: 1 };
  const board = { sectionId: "guide", teamId: "variant" };
  const copy = { ...board, timing: "", upgrade: "七级小搜" };
  const row = { ...copy, override: "pin", group: "featured", position: 2, tier: "A+" };
  const rows = [sibling, row];
  assert.deepEqual(changeRecommendationVisibility(rows, board, "exclude"), [
    sibling, { ...copy, override: "exclude", group: "featured", tier: "A+" },
  ]);
  assert.deepEqual(changeRecommendationVisibility(rows, board, "auto"), [sibling, copy]);
  const excluded = changeRecommendationVisibility([sibling], board, "exclude");
  assert.deepEqual(excluded, [sibling, { ...board, override: "exclude" }]);
  assert.deepEqual(changeRecommendationVisibility(excluded, board, "auto"), [sibling]);
  assert.equal(row.position, 2);
  assert.equal(row.override, "pin");
});

test("dragging tiered featured cards preserves their ratings and does not move regular or other featured siblings", () => {
  const slot = (teamId, sectionId, group, tier) => ({ teamId, sectionId, title: teamId, group, tier });
  const slots = [slot("rock", "guide", "featured", "OP"), slot("alternate", "guide", "featured", "A+"),
    slot("standard", "guide", "fast8", "S")];
  const rows = [
    { teamId: "rock", sectionId: "guide", group: "featured", tier: "OP", position: 1, override: "include" },
    { teamId: "alternate", sectionId: "guide", group: "featured", tier: "A+", position: 2, override: "pin" },
    { teamId: "standard", sectionId: "guide", tier: "S", position: 1, override: "include" },
  ];
  const reordered = reorderRecommendation(rows, slots, "rock", "alternate", []);
  assert.deepEqual(reordered.find(row => row.teamId === "rock"), { ...rows[0], position: 2 });
  assert.deepEqual(reordered.find(row => row.teamId === "alternate"), { ...rows[1], position: 1 });
  assert.deepEqual(reordered.find(row => row.teamId === "standard"), rows[2]);
  assert.equal(reorderRecommendation(rows, slots, "rock", "standard", []), rows);
});

const sampledBatch = { patch: "19.1c", queue: "PBE", updatedAt: "2026-11-26T00:00:00Z", days: 3, spansBuilds: true };

function renderSample(card) {
  return renderToStaticMarkup(createElement(RecommendationSample, { card, stats: sampledBatch, labelId: "sample", open: true }));
}

function renderCards(cards, stats, editor = {}) {
  return renderToStaticMarkup(createElement(PatchRecommendationList, { home: "/", stats, cards, ...editor }));
}

test("推荐卡按主C身份取当前盘装备，缺少数据时不借用主坦装备", () => {
  const card = {
    ...recommendation("fast9", "board"),
    avatars: [
      { role: "主坦", unit: { id: "tank", name: "前排", image: "/tank.jpg" } },
      { role: "主C", unit: { id: "carry", name: "后排", image: "/carry.jpg" } },
    ],
    team: { id: "board", pieces: [
      { unitId: "tank", items: ["vest"] },
      { unitId: "carry", items: ["missing", "bow"] },
    ] },
  };
  const html = renderCards([card], sampledBatch);
  assert.match(html, /aria-label="后排出装 反曲之弓"/);
  assert.doesNotMatch(html, /锁子甲|missing/);
  card.team.pieces.pop();
  assert.doesNotMatch(renderCards([card], sampledBatch), /rec-loadout|锁子甲/);
});

test("the recommendation card shows mean placement and win rate with a compact game count in its label", () => {
  const card = {
    group: "fast9", title: "速九阵容", team: { id: "board" },
    rise: { previousMean: 4.52, mean: 4.39, topFourGain: 3.2 },
    rating: { sectionId: "guide", mean: 3.41, games: 1234, topFourRate: .681, winRate: .215, sampleScope: "9 级结算" },
    timing: "血量和经济都高再上九。", upgrade: "经济足够时升九。", avatars: [], stages: [],
  };
  const html = renderCards([card], sampledBatch);
  assert.doesNotMatch(html, /<dialog|home-sample-detail/);
  assert.match(html, /class="comp-rise".*Trend/);
  const detail = renderSample(card);
  assert.match(html, /title="平均排名 3\.41 · 前四 68\.1% · 夺冠率 21\.5% · 1\.2K 场 · PBE 19\.1c · 体系样本 · 9 级结算"/);
  assert.match(html, /aria-label="平均排名 3\.41 · 前四 68\.1% · 夺冠率 21\.5% · 1\.2K 场 · PBE 19\.1c · 体系样本 · 9 级结算"/);
  assert.match(html, /<span class="home-patch-mean-label">均名<\/span> <b>3\.41<\/b><\/span>/);
  assert.match(detail, /<span class="home-patch-win-rate">夺冠率 <b>21\.5%<\/b><\/span>/);
  const visibleText = html.replace(/<[^>]+>/g, "");
  assert.match(visibleText, /采样窗口跨热补/);
  assert.match(visibleText, /开局血量和经济都高再上九/);
  assert.match(html, /<dt>节奏<\/dt><dd class="home-upgrade">经济足够时升九。<\/dd>/);
  assert.match(visibleText, /1\.2K 场/);
  assert.match(detail, /<dialog class="home-sample-detail".*前四 68\.1%/);
  assert.doesNotMatch(visibleText, /提档|不应显示/);
  assert.match(detail, /单日均名 4\.52 → 4\.39，前四率较昨日 \+3\.2 个百分点/);
});

test("the update line uses its own batch scope and the feature has a separate row above win rate", () => {
  const tierFilter = rankScope.rankedTiers.slice(5);
  const cohort = { tierFilter, patchWindowDays: 30 };
  const cards = [{
    ...recommendation("reroll", "K/DA转芬妮"),
    rating: { sectionId: "guide", mean: 4.25, games: 173170, winRate: .189 },
    features: [{ name: "K/DA转", holderName: "芬妮", mean: 4.02, games: 53513, winRate: .206 }],
  }];
  const url = "https://example.test/comps_stats?days=30&rank=" + tierFilter.join(",");
  const batch = { ...sampledBatch, queue: "RANKED", statsUrl: url, days: 30, spansBuilds: false };
  const html = renderCards(cards, batch, { cohort });
  assert.match(html, /体系更新 <time[^>]*>11\/26 08:00<\/time> · 翡翠以上<\/p>/);
  assert.match(html, /data-sample-rank="CHALLENGER,DIAMOND,EMERALD,GRANDMASTER,MASTER"/);
  const platinum = renderCards(cards, { ...batch, patch: "19.1b", statsUrl: url + ",PLATINUM" },
    { cohort, previousBuild: true });
  assert.match(platinum, /上一版参考 · RANKED 19\.1b · <time[^>]*>11\/26 08:00<\/time> · 白金以上<\/p>/);
  assert.doesNotMatch(platinum, /翡翠以上/);
  const detail = renderSample(cards[0]);
  assert.match(detail, /体系均名<\/span> <b>4\.25<\/b>.*<dialog .*K\/DA转 4\.02<\/span> · 由芬妮携带/);
  assert.match(detail, /aria-label="K\/DA转 4\.02，「K\/DA转」芬妮 · 53\.5K 场 · 登顶 20\.6%"/);
  const previous = renderCards(cards, { ...sampledBatch, statsUrl: "https://example.test/comps_stats?days=3" },
    { cohort, previousBuild: true });
  assert.match(previous, /上一版参考 · PBE 19\.1c · <time[^>]*>11\/26 08:00<\/time> · 近 3 天 · 采样窗口跨热补<\/p>/);
  assert.doesNotMatch(previous, /白金以上|翡翠以上/);
});

test("an unsampled recommendation leaves the data slot empty; core samples keep their label and use the same tooltip for counts", () => {
  const card = {
    group: "fast9", title: "探戈爵士卡牌", team: { id: "board" },
    rating: { sectionId: "guide", teamId: "board", name: "探戈爵士卡牌", carryId: "twistedfate" },
    opening: "", avatars: [], stages: [],
  };
  const html = renderCards([card]);
  assert.match(html, /href="\/guides\/guide\?team=board/);
  assert.doesNotMatch(html, /均名|平均排名|前四|夺冠率|home-patch-mean|home-patch-sample|数据更新/);
  assert.doesNotMatch(html, /owner-home-card-action|data-owner-editing|调整探戈爵士卡牌的推荐/);
  const editing = renderCards([card], undefined, { onEdit: () => {}, selectedEntry: "guide:board" });
  assert.match(editing, /data-owner-editing="true" data-owner-selected="true"/);
  assert.match(editing, /aria-label="调整探戈爵士卡牌的推荐"/);
  const mixed = renderCards([card, {
    ...card, team: { id: "sampled" }, rating: { sectionId: "guide2", mean: 4.12, games: 1200 },
  }], sampledBatch);
  assert.match(mixed, /采样窗口跨热补/);
  assert.match(mixed, /均名<\/span> <b>4\.12<\/b>/);
  assert.doesNotMatch(mixed, /home-patch-win-rate|夺冠率|站主推荐|推荐草稿|\d+ 人口/);
  const core = { ...card, coreMean: true, rating: {
    sectionId: "guide", mean: 3.90, games: 1443, winRate: .1337, sampleScope: "近三天 · 不限人口",
  } };
  const sampledCore = renderCards([core], sampledBatch);
  assert.match(sampledCore, /核心均名<\/span> <b>3\.90<\/b>/);
  assert.match(renderSample(core), /夺冠率 <b>13\.4%<\/b>/);
  assert.match(sampledCore, /title="[^"]*1\.4K 场/);
  assert.match(sampledCore.replace(/<[^>]+>/g, ""), /1\.4K 场/);
  assert.doesNotMatch(sampledCore, /体系样本/);
});

function recommendation(group, id, tier) {
  return { group, tier, title: id, team: { id }, rating: { sectionId: id }, avatars: [], stages: [] };
}

test("综合推荐仅在两张卡都可见时并排提供两条德莱文攻略，编辑和专项排序仍各自独立", () => {
  const a = recommendation("reroll", "sample-block-0407", "A+");
  const b = recommendation("reroll", "choreographer-draven-viego", "B");
  const jinx = { ...recommendation("fast8", "sample-block-0307", "A"), dataOrder: 2, strategy: "8级成型" };
  const iron = { ...recommendation("fast9", "pentakill-mordekaiser", "A"), dataOrder: 1 };
  const ahri = recommendation("fast8", "sample-block-0854", "B");
  const opening = recommendation("reroll", "ocean-ashe-lulu", "B");
  const options = { useReaderLayout: true, mode: "auto" };
  const html = renderCards([a, b, jinx, ahri, iron, opening], undefined, options);
  assert.equal(html.match(/<article /g).length, 5);
  assert.doesNotMatch(html, /8级成型/);
  assert.match(html, /佛耶戈来得早 · choreographer-draven-viego/);
  assert.match(html, /能上九再选<\/h2>.*pentakill-mordekaiser.*sample-block-0307.*sample-block-0854.*特定开局<\/h2>.*ocean-ashe-lulu/);
  for (const alternate of [{ initialTierGroup: "B" }, { mode: "win" }, { mode: "top4" }, { onEdit: () => {} }]) {
    const rendered = renderCards([a, b], undefined, { ...options, ...alternate });
    assert.match(rendered, /id="guide-card-patch-choreographer-draven-viego-/);
    assert.doesNotMatch(rendered, /佛耶戈来得早/);
  }
  assert.doesNotMatch(renderCards([a], undefined, options), /choreographer-draven-viego/);
});

test("each card's short accessibility references resolve locally and preserve its public return anchor", () => {
  const cards = [recommendation("featured", "first-board", "S"), recommendation("fast8", "second-board", "A")];
  const html = renderCards(cards);
  const articles = [...html.matchAll(/<article\b[^>]*>.*?<\/article>/g)].map(match => match[0]);
  assert.equal(articles.length, cards.length);
  const used = new Set();
  for (const [index, article] of articles.entries()) {
    const { rating, team } = cards[index];
    const cardKey = `patch-${rating.sectionId}-${team.id}`;
    const anchor = "guide-card-" + cardKey;
    const back = position.homeGuideReturn("/", cardKey, team.id);
    assert.ok(article.includes(`id="${anchor}"`));
    assert.ok(article.includes(`href="${reading.guideLink(rating.sectionId, team.id, back).replaceAll("&", "&amp;")}"`));
    const link = article.match(/<a\b[^>]*>/)[0];
    for (const attr of ["aria-labelledby", "aria-describedby"]) {
      const refs = link.match(new RegExp(attr + '="([^"]+)"'))[1].split(" ");
      for (const ref of refs) {
        assert.ok(!ref.includes(anchor) && !used.has(ref), ref);
        assert.equal(article.split(` id="${ref}"`).length, 2, ref);
        used.add(ref);
      }
    }
  }
});

test("homepage opening remains visible until an owner explicitly hides the copy", () => {
  const card = { ...recommendation("fast8", "原卡", "A"), opening: "原有的进场原文" };
  assert.match(renderCards([card]), /原有的进场原文/);
  assert.doesNotMatch(renderCards([card]), /编辑原卡的卡片文案/);
  assert.doesNotMatch(renderCards([{ ...card, timing: "" }]), /原有的进场原文/);
  assert.match(renderCards([card], undefined, { onEditCopy: () => {} }), /编辑原卡的卡片文案/);
});

test("featured renders first, visitor empties disappear, and owners can add from the empty header", () => {
  const reroll = recommendation("reroll", "赌狗阵容");
  const featured = recommendation("featured", "推荐阵容");
  const add = { onAddFeatured: () => {} };
  assert.equal(renderCards([]), "");
  assert.doesNotMatch(renderCards([reroll]), /home-patch-featured|添加推荐阵容/);
  const emptyEditor = renderCards([], undefined, add);
  assert.match(emptyEditor, /<h2 id="home-patch-featured">推荐<\/h2><button[^>]*><span[^>]*>\+<\/span> 添加推荐阵容<\/button>/);
  assert.doesNotMatch(emptyEditor, /href="#home-patch-featured"|home-patch-cards/);
  const filled = renderCards([reroll, featured], undefined, add);
  assert.match(filled, /<nav[^>]*><a href="#home-patch-featured">推荐<\/a><a href="#home-patch-reroll">赌狗<\/a>/);
  assert.match(filled, /<h2 id="home-patch-featured">推荐<\/h2>.*添加推荐阵容.*<h2 id="home-patch-reroll">/);
  assert.match(renderCards([featured]), /href="#home-patch-featured"/);
});

test("each optional strength tier is an unboxed SVG with an accessible label and a unique gradient", () => {
  const tiers = ["OP", "S+", "A", "B", "A-"];
  const html = renderCards(tiers.map((tier, index) => recommendation("featured", `board-${index}`, tier)));
  const marks = [...html.matchAll(/<svg\b[^>]*class="home-patch-tier-mark".*?<\/svg>/g)].map(match => match[0]);
  assert.equal(marks.length, tiers.length);
  const gradients = new Set();
  for (const [index, tier] of tiers.entries()) {
    const mark = marks[index];
    assert.ok(mark.includes(`aria-label="强度评级 ${tier}"`));
    const gradient = mark.match(/<linearGradient id="([^"]+)"/)[1];
    gradients.add(gradient);
    assert.ok(mark.includes(`fill="url(#${gradient})"`));
    const renderedGlyph = [...mark.matchAll(/<text\b[^>]*>([^<]+)<\/text>/g)].map(match => match[1]).join("");
    assert.equal(renderedGlyph, tier.replace("-", "–"));
    assert.match(mark, /stroke="var\(--tier-edge\)" stroke-width="0\.55"/);
    assert.doesNotMatch(mark, /<rect\b/);
    assert.equal(mark.includes("home-patch-tier-star"), tier === "OP");
  }
  assert.equal(gradients.size, tiers.length);
  assert.doesNotMatch(renderCards([recommendation("featured", "unrated")]), /home-patch-tier-mark|data-tier/);
});

test("repeated ratings share one glyph per visible list, including filtered and reordered cards", () => {
  const cards = [recommendation("fast8", "first", "S+"), recommendation("featured", "second", "S+"),
    recommendation("fast9", "third", "A")];
  for (const visible of [cards, cards.toReversed()]) {
    const list = key => createElement(PatchRecommendationList, { key, home: "/", cards: visible, initialTierGroup: "S" });
    const html = renderToStaticMarkup(createElement("div", null, list("one"), list("two")));
    const groups = [...html.matchAll(/<g id="([^"]+)" aria-hidden="true">/g)].map(match => match[1]);
    const references = [...html.matchAll(/<use href="#([^"]+)"/g)].map(match => match[1]);
    assert.equal(groups.length, 2);
    assert.equal(new Set(groups).size, 2);
    assert.deepEqual(references, groups);
    assert.equal(html.match(/aria-label="强度评级 S\+"/g).length, 4);
    assert.doesNotMatch(html, /强度评级 A/);
  }
});

test("tier filter bar hides when no card is rated and only shows present merged tier buckets", () => {
  assert.doesNotMatch(renderCards([recommendation("fast8", "plain")]), /home-patch-tier-filter/);
  const cards = [
    recommendation("featured", "op-card", "OP"),
    recommendation("reroll", "s-plus", "S+"),
    recommendation("fast8", "s-minus", "S-"),
    recommendation("fast8", "a-plus", "A+"),
    recommendation("fast9", "a-minus", "A-"),
  ];
  const all = renderCards(cards);
  assert.match(all, /aria-label="按评级筛选推荐阵容"/);
  assert.match(all, /data-tier="OP"/);
  assert.match(all, /data-tier="S"/);
  assert.match(all, /data-tier="A"/);
  assert.doesNotMatch(all, /aria-label="仅看 B 级"/);

  const onlyS = renderCards(cards, undefined, { initialTierGroup: "S" });
  assert.match(onlyS, /s-plus/);
  assert.match(onlyS, /s-minus/);
  assert.doesNotMatch(onlyS, /op-card|a-plus|a-minus|home-patch-featured|home-patch-fast9/);

  assert.doesNotMatch(onlyS, /data-sortable|data-sort-handle/);

  const ownerOnlyS = renderCards(cards, undefined, {
    initialTierGroup: "S", onEditCopy: () => {}, onReorder: () => {},
  });
  assert.match(ownerOnlyS, /data-sort-id="s-plus"/);
  assert.match(ownerOnlyS, /data-sort-id="s-minus"/);
  assert.match(ownerOnlyS, /aria-label="调整顺序：s-minus"/);
  assert.match(ownerOnlyS, /data-sort-group="fast9"/);
  assert.doesNotMatch(ownerOnlyS, /op-card|a-plus|a-minus/);

  const onlyA = renderCards(cards, undefined, { initialTierGroup: "A" });
  assert.match(onlyA, /a-plus/);
  assert.match(onlyA, /a-minus/);
  assert.doesNotMatch(onlyA, /s-plus|s-minus|op-card/);

  const missingB = renderCards(cards, undefined, { initialTierGroup: "B" });
  assert.match(missingB, /op-card/);
  assert.match(missingB, /s-plus/);
  assert.match(missingB, /a-minus/);

  // Style/cost filtering may empty the current rating without clearing it.
  const onlyFast8 = cards.filter(card => card.group === "fast8");
  const narrowed = stats.filterRecommendationTier(onlyFast8, "S", true);
  assert.deepEqual(narrowed.visible.map(card => card.tier), ["S-"]);
  const empty = stats.filterRecommendationTier(onlyFast8, "OP", true);
  assert.equal(empty.visible.length, 0);
  const filtered = renderCards(onlyFast8, undefined, { tierFilter: { ...empty, change: () => {} } });
  assert.match(filtered, /aria-label="仅看 OP 级" aria-pressed="true"/);
  assert.doesNotMatch(filtered, /s-minus|a-plus/);
});

test("cross-group moves preserve tier and timing, compact the source, and support an empty target", () => {
  const slot = (teamId, group, tier) => ({ teamId, sectionId: teamId, title: teamId, group, tier });
  const slots = [slot("first", "fast9", "S"), slot("staying", "fast9"), slot("eighth", "fast8"), slot("last", "fast8")];
  const rows = [
    { teamId: "first", sectionId: "first", override: "pin", position: 1, tier: "S", timing: "进场条件" },
    { teamId: "staying", sectionId: "staying", override: "include", position: 2 },
    { teamId: "last", sectionId: "last", override: "include", position: 2 },
  ];
  const moved = reorderRecommendation(rows, slots, "first", "last", slots, "fast8");
  assert.deepEqual(moved, [
    { ...rows[1], position: 1 },
    { ...rows[2], position: 3 },
    { ...rows[0], group: "fast8", position: 2 },
  ]);
  const after = reorderRecommendation(rows, slots, "first", "last", slots, "fast8", true);
  assert.equal(after.find(row => row.teamId === "first").position, 3);
  const empty = reorderRecommendation(rows, slots, "first", undefined, slots, "featured");
  assert.deepEqual(empty.find(row => row.teamId === "first"), { ...rows[0], group: "featured", position: 1 });
});
