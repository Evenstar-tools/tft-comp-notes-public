import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { guideTraitCounts, guideActionSummary, recommendationGuideAdvice, primaryFirst, matchGuideTeams, sourceSummary, guideFacets, guidePlaystyle, guideRoster, guideBody, guideRoute, guideRollLevel, guideStrategyLabel, guideTitleWithoutPlaystyle, guideUnitMatch, readingNotes, isAuthoringIntroduction, isEditorialSection, parseGuideFilters, guideSectionWithCurrentNames } from "../domain/guide-reading.ts";
import { directoryCards } from "../domain/guide-directory.ts";
import { resolveGuideSectionId } from "../domain/guide-slugs.ts";
import { displayGuideName, displayTraitNames } from "../domain/trait-names.mjs";
import { comboStarMask, comboTierCounts } from "../domain/combo-tiers.ts";
import { guideStyleKey, guideWearerQuery, homeGuideFilter, matchOpeningSearch, openingSearch, searchPhaseNote } from "../domain/guide-search.ts";
import { canRankRecommendations, compareGuideFamilyPerformance, currentFamilyBatch, currentRecommendationEvidence, previousRecommendationDeadline, familyMetricValue, formatRecommendationMean, guideDirectoryTier, guideFamilyRows, hasHomeRecommendationSample, recommendationGroup, recommendationTier, recommendationScore, selectDataRecommendations, selectRecommendationRoutes } from "../domain/guide-family-stats.ts";
import { posterShareLink, readPosterShare, validItemLibraryReturn } from "../domain/links.ts";
import { compactGuideParagraph, compactUtilityCopy, rememberGuideCopy } from "../domain/guide-copy.ts";
import { heroGuideIndex } from "../domain/hero-guides.ts";
import { heroAugmentForUnit, heroAugmentProfileLink } from "../domain/hero-augments.ts";
import { validHeroReturn } from "../domain/library-navigation.ts";
import { rerollHeadingTeam } from "../domain/reroll-stages.ts";
import { homeTab, homeTabs } from "../domain/home-view.ts";
import { latestGuideActivity } from "../domain/guide-recency.ts";
import { comparisonBoards, comparisonChoices, compareRosters } from "../domain/guide-compare.ts";
import { boardDetailName } from "../domain/board-label.ts";
import { homeGuidePreview } from "../domain/home-guide-preview.ts";
import { guideNavigationHref } from "../domain/guide-navigation.ts";

const json = file => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8"));
const data = json("../data/season.json");
const pbeAugmentEdition = "s19-pbe-19.2.0.6059170";
const meta = json("../data/combos-s19-meta.json");
const tiers = json("../data/combo-tiers-s19.json").traits;
const teams = [{id:"jazz",name:"备选",pieces:[{unitId:"bard"},{unitId:"ziggs"}]}, {id:"nine",name:"九人口",pieces:[{unitId:"ziggs"},{unitId:"nidalee"}]}];

test("常规目录按筛后顺序合并同篇入口，保留分支原盘与独立样本", () => {
  for (const slug of ["guofeng-xayah", "hitmaker-draven", "true-damage-senna"]) {
    const section = { id: resolveGuideSectionId(slug) };
    const first = { section, cardId: "lead", team: { id: "a" }, rating: { games: 512 } };
    const other = { section, cardId: "other", team: { id: "b" }, rating: undefined };
    const unrelated = { ...first, section: { id: "different" } };
    const { cards } = directoryCards([first, unrelated, other], true);
    assert.deepEqual(cards, [{ ...first, otherRoutes: [other] }, unrelated]);
    assert.deepEqual(directoryCards([other], false).cards, [other]);
    assert.equal("otherRoutes" in first, false);
  }
});

test("homepage views and legacy hero augment deep links select the right tab", () => {
  assert.deepEqual(homeTabs.map(tab => [homeTab(parseGuideFilters(tab.filters)), tab.label]), [
    ["recommended", "本版推荐"], ["tier-wall", "梯队速览"], ["comp-trends", "阵容趋势"], ["archive", "全部攻略"],
  ]);
  for (const query of [{ view: "hero-augments" }, { category: "英雄强化阵容" }]) {
    const filters = parseGuideFilters({ ...query, q: "安妮", cost: "2" });
    assert.equal(homeTab(filters), "archive");
    assert.equal(filters.view, "hero-augments");
    assert.equal(filters.q, "安妮");
    assert.equal(filters.cost, "2");
  }
  assert.equal(homeTab(parseGuideFilters({ sort: "mean" })), "archive");
});

test("装备选阵返回保留重复散件和棋子筛选，梯队页不接管选阵参数", () => {
  const pick = { gear: "@SilvermereDawn.RecurveBow.RecurveBow", gearUnit: "伊泽瑞尔" };
  const url = new URL(guideNavigationHref("/", pick), "https://tft.local");
  const filters = parseGuideFilters(Object.fromEntries(url.searchParams));
  assert.equal(filters.gear, pick.gear);
  assert.equal(filters.gearUnit, pick.gearUnit);
  assert.equal(parseGuideFilters({ ...pick, view: "tier-wall" }).gear, undefined);
  assert.equal(parseGuideFilters({ ...pick, gear: "http://invalid/" }).gearUnit, undefined);
});

test("latest guides keep the limit and rank recorded branches and reviewed strategy changes", () => {
  const filters = parseGuideFilters({ sort: "latest", limit: "20", view: "hero-augments", category: "次选" });
  assert.equal(homeTab(filters), "archive");
  assert.equal(guideNavigationHref("/", filters), "/?sort=latest&limit=20");
  assert.equal(parseGuideFilters({ sort: "latest", limit: "200" }).limit, undefined);
  assert.equal(parseGuideFilters({ sort: "category", limit: "20" }).limit, undefined);

  const recordedAt = "2026-12-01T00:00:00.000Z";
  const branchAt = "2026-12-03T00:00:00.000Z";
  const editedAt = "2026-12-04T00:00:00.000Z";
  const section = { recordedAt, stageTeamIds: ["transition", "cap"] };
  const primary = { id: "main", name: "八级成型", recordedAt, updatedAt: editedAt, pieces: [] };
  const transition = { id: "transition", name: "七级过渡", recordedAt: editedAt, pieces: [] };
  const cap = { id: "cap", name: "九级补牌", recordedAt: branchAt, pieces: [] };
  assert.deepEqual(latestGuideActivity(section, [primary, transition]), { at: Date.parse(recordedAt), branch: undefined });
  assert.deepEqual(latestGuideActivity(section, [primary, transition, cap]), { at: Date.parse(branchAt), branch: cap });
  const sameLevel = { ...cap, name: "八级成型变阵" };
  assert.deepEqual(latestGuideActivity({ ...section, statsTeamIds: [] }, [primary, transition, sameLevel]),
    { at: Date.parse(branchAt), branch: sameLevel });

  const revised = homeGuidePreview({ ...section, teams: [primary, transition, cap], blocks: [] }, data,
    { recordedAt, strategyUpdatedAt: editedAt });
  assert.equal(revised.recordedAt, recordedAt);
  assert.deepEqual(latestGuideActivity(revised, revised.teams), { at: Date.parse(editedAt), branch: undefined });
  assert.deepEqual(latestGuideActivity({ ...revised, strategyUpdatedAt: recordedAt }, revised.teams),
    { at: Date.parse(branchAt), branch: revised.teams[2] });
});

test("攻略盘按选定的娑娜主打和合奏组计数，不影响普通棋盘", () => {
  const board = { pieces: ["kennen", "ekko", "yasuo", "akali-true-damage", "sona", "kayn", "nasus"]
    .map(unitId => ({ unitId, stars: 1, items: [] })) };
  const levels = team => guideTraitCounts(team, data).filter(t => ["collab", "true-damage"].includes(t.id) && t.active)
    .map(t => [t.id, t.level]);
  assert.deepEqual(levels({ ...board, traitChoices: { sonaBand: "true-damage", medleyGroup: 11 } }),
    [["true-damage", 5], ["collab", 3]]);
  assert.deepEqual(levels(board), [["true-damage", 3]]);
});

test("有独立过渡盘的变阵只展示自己的阶段，主阵仍能切到变阵", () => {
  const primary = teams[1];
  const variant = { ...teams[0], name: "十级成型" };
  const early = { ...primary, id: "early", name: "八级过渡" };
  const section = { primaryTeamId: primary.id, teams: [primary, variant, early], blocks: [], reroll: { stages: [
    { teamId: variant.id, parentTeamId: primary.id, boardRole: "variant", name: variant.name },
    { teamId: early.id, parentTeamId: variant.id, boardRole: "stage", name: early.name },
  ] } };
  assert.equal(guideRoute(section, section.teams, primary).choices[0].team, variant);
  for (const board of [early, variant]) {
    const route = guideRoute(section, section.teams, board);
    assert.deepEqual(route.phases.map(step => step.team), [early, variant]);
    assert.equal(rerollHeadingTeam(section, board), variant);
  }
});

test("mutually linked stages keep the selected board's heading", () => {
  const [transition, primary] = teams;
  const transitionStage = { teamId: transition.id, boardRole: "stage" };
  const section = { primaryTeamId: primary.id, teams, reroll: { stages: [transitionStage] } };
  assert.equal(rerollHeadingTeam(section, transition), primary);

  section.reroll.stages.push({ teamId: primary.id, parentTeamId: transition.id, boardRole: "stage" });
  assert.equal(rerollHeadingTeam(section, transition), transition);
  assert.equal(rerollHeadingTeam(section, primary), primary);
});

test("S19 guide titles and stage labels use current trait names with the original board IDs", () => {
  const guide = { id: "original", title: "四酷炫德莱文", category: "慢搜阵容", primaryTeamId: "draven",
    teams: [{ id: "draven", name: "花式德莱文", webTitle: "7级 · 双花射", pieces: [] }],
    reroll: { stages: [{ teamId: "draven", name: "疾风泽丽" }] },
    blocks: [{ id: "heading", type: "heading", text: "六保镖", elements: [{ text_run: { content: "六保镖" } }] },
      { id: "notes", type: "text", text: "德莱文可以带泰坦的坚决。" }],
  };
  const display = guideSectionWithCurrentNames(guide);
  assert.equal(display.title, "四大触打击乐德莱文");
  assert.equal(display.id, guide.id);
  assert.equal(display.primaryTeamId, guide.primaryTeamId);
  assert.equal(display.teams[0].name, "花式德莱文");
  assert.equal(display.teams[0].webTitle, "7级 · 双花式射手");
  assert.equal(display.reroll.stages[0].name, "迅击鼓手泽丽");
  assert.equal(display.blocks[0].elements[0].text_run.content, "六护卫");
  assert.equal(display.blocks[1].text, guide.blocks[1].text);
  assert.equal(guide.title, "四酷炫德莱文");
  assert.equal(displayGuideName("四炫酷德莱文 · 双保镖"), "四大触打击乐德莱文 · 双护卫");
  assert.equal(displayTraitNames("海洋之歌纹章、金曲制作人纹章，泰坦的坚决"), "海之歌纹章、音乐制作人纹章，泰坦的坚决");
  assert.equal(displayGuideName("七海洋扎克男枪"), "七海之歌扎克男枪");
  assert.equal(displayGuideName("8级 · 三海三杀三摇滚"), "8级 · 三海之歌三杀三摇滚恶魔");
  assert.equal(displayGuideName("花式射手 · 情绪摇滚 · 五杀天使 · 七离子金克丝"), "花式射手 · 情绪摇滚 · 五杀天使 · 七离子金克丝");
  assert.equal(displayGuideName(display.title), display.title);
});

test("hero positioning uses the actual linked board and only recommends solo Amumu when adjoining cells are empty", () => {
  const final = { id: "final", name: "8级成型", notes: "", pieces: [] };
  const front = { unitId: "amumu", position: 3, stars: 2, items: ["TFT_Item_Evenshroud", "TFT_Item_WarmogsArmor"] };
  const ally = { unitId: "braum", position: 1, stars: 2, items: [] };
  const stage = { id: "stage", name: "7级四舞者", notes: "", pieces: [front, ally] };
  const guide = { id: "lineup", title: "六舞者佛耶戈", category: "慢搜阵容", kind: "guide",
    primaryTeamId: final.id, teams: [final, stage], blocks: [],
    reroll: { stages: [{ teamId: stage.id, name: stage.name, notes: "", roles: [{ label: "主坦", units: ["amumu"] }] }],
      advice: {}, added: [], corrected: [] } };
  const [entry] = heroGuideIndex([guide], data).amumu;
  assert.equal(entry.boardId, stage.id);
  assert.equal(entry.group, "过渡");
  assert.equal(entry.role, "主坦");
  assert.deepEqual(entry.example, { position: 3, stars: 2, items: front.items, positioning: "前排单顶，开战时身边六格留空。" });
  const together = { ...stage, pieces: [front, { ...ally, position: 4 }] };
  const [adjacent] = heroGuideIndex([{ ...guide, teams: [final, together] }], data).amumu;
  assert.equal(adjacent.example.positioning, undefined);
  const [unknown] = heroGuideIndex([{ ...guide, reroll: undefined }], data).amumu;
  assert.equal(unknown.example.positioning, undefined);
});

test("hero augment skills and recommended gear track all seven catalogued S19 PBE augments", () => {
  const catalog = json("../data/augment-catalog.json");
  const choices = data.units.flatMap(unit => heroAugmentForUnit(unit.id, pbeAugmentEdition) ?? []);
  assert.equal(choices.length, 7);
  assert.deepEqual(choices.map(choice => choice.id).sort(), catalog.rows.filter(row => row.kind === "hero").map(row => row.apiName).sort());
  const itemIds = new Set(data.items.map(item => item.id));
  for (const choice of choices) {
    assert.notEqual(choice.baseRole, choice.role);
    assert.ok(choice.ability && choice.gear.length > 0);
    for (const build of choice.gear) {
      assert.equal(build.items.length, 3);
      assert.ok(build.items.every(id => itemIds.has(id)));
    }
    assert.equal(validHeroReturn(heroAugmentProfileLink(choice)), heroAugmentProfileLink(choice));
  }
});

test("ranked hero augment comparisons use formal skills for the verified patch and never reuse PBE numbers", () => {
  const ranked = json("../data/hero-augments-ranked.json");
  const live = data.units.flatMap(unit => heroAugmentForUnit(unit.id, ranked.edition) ?? []);
  assert.equal(live.length, 7);
  assert.deepEqual(live.map(choice => choice.id).sort(), ranked.rows.map(choice => choice.id).sort());
  const annie = live.find(choice => choice.unitId === "annie");
  assert.match(annie.ability, /4%.*190\/285\/475/);
  assert.equal(annie.maxMana, 30);
  assert.match(heroAugmentForUnit("annie", pbeAugmentEdition).ability, /4%.*190\/285\/475 魔法伤害/);
  const next = heroAugmentForUnit("annie", "s19-live-19.2.0.9999999");
  assert.equal(next.ability, annie.effect);
  assert.equal(next.maxMana, undefined);
  assert.equal(heroAugmentForUnit("annie", "s18-live-18.7"), undefined);
});

test("an augment guide is only an enhanced example for its matching champion", () => {
  const team = { id: "eight", name: "8级成型", notes: "", pieces: [
    { unitId: "kennen", position: 1, stars: 3, items: [] },
    { unitId: "lillia", position: 2, stars: 2, items: [] },
  ] };
  const guide = {
    id: "electric", title: "电能凯南", category: "英雄强化阵容", kind: "guide", teams: [team],
    blocks: [{ type: "text", text: "专属强化：他是电 他是光" }],
  };
  const result = heroGuideIndex([guide], { ...data, id: pbeAugmentEdition });
  assert.equal(result.kennen[0].augmentId, "DA_Kennen19_HeroAugment");
  assert.equal(result.lillia[0].augmentId, undefined);
  const ranked = heroGuideIndex([guide], { ...data, id: "s19-live-19.1" });
  assert.equal(ranked.kennen[0].augmentId, "DA_Kennen19_HeroAugment");
  assert.equal(ranked.lillia[0].augmentId, undefined);
});

test("guide copy removes repeated gear and sentences while keeping swaps and alternate builds", () => {
  const team = { id: "eight", pieces: [
    { unitId: "jhin", items: ["TFT_Item_InfinityEdge", "TFT_Item_Deathblade"] },
    { unitId: "leona", items: [data.items.find(item => item.name === "日炎斗篷").id] },
  ] };
  const seen = new Set();
  rememberGuideCopy("4-2 上八。", seen);
  assert.equal(compactGuideParagraph("4-2上八。锤石两星接肉装。", team, data, seen), "锤石两星接肉装。");
  assert.equal(compactGuideParagraph("主C：烬。无尽、死亡之刃。", team, data, seen), "");
  assert.equal(compactGuideParagraph("主C：烬。无尽、死亡之刃。缺破甲换轻语。", team, data, seen), "烬：缺破甲换轻语。");
  assert.equal(compactGuideParagraph("主C：烬。无尽、轻语。", team, data, seen), "主C：烬。无尽、轻语。");
  const guFeng = { id: "gu-feng", pieces: [
    { unitId: "janna", items: ["TFT_Item_Morellonomicon"] },
    { unitId: "lee-sin", items: ["TFT_Item_Bloodthirster"] },
  ] };
  assert.equal(compactGuideParagraph("副C：迦娜。鬼书。李青接饮血。", guFeng, data, seen), "");
  assert.equal(compactGuideParagraph("副C：迦娜。鬼书。李青两星再接饮血。", guFeng, data, seen), "李青两星再接饮血。");
  const opening = "霞来得早、场面能赢就走四国风。八级用四心之钢打工，先让霞上场做任务。";
  assert.equal(compactGuideParagraph(opening, guFeng, data, seen), opening);
  assert.equal(compactGuideParagraph(opening, guFeng, data, seen, "霞来得早、能连胜再走，八级先做解锁，稳血再上九。"), "八级用四心之钢打工。");
  assert.equal(compactUtilityCopy("日炎补重伤。接敌前站烬同侧。", "leona", team, data), "接敌前站烬同侧。");
  assert.equal(compactUtilityCopy("带日炎，贴对面前排。", "leona", team, data), "贴对面前排。");
  assert.equal(compactUtilityCopy("拿日炎，再考虑卖过渡牌。", "leona", team, data), "拿日炎，再考虑卖过渡牌。");
  assert.equal(compactUtilityCopy("带日炎，贴对面前排。", "jhin", team, data), "带日炎，贴对面前排。");
});

test("guide copy keeps item handoffs and alternative strategies when their equipment list is already shown", () => {
  const guFeng = { id: "00000000-0000-4000-8000-000000000104", pieces: [
    { unitId: "wukong", items: ["TFT_Item_GargoyleStoneplate", "TFT_Item_WarmogsArmor", "TFT_Item_Redemption"] },
  ] };
  const tank = "主坦：孙悟空。石像鬼、狂徒、振奋。八级布隆代持，蕾欧娜先带日炎补重伤。";
  assert.equal(compactGuideParagraph(tank, guFeng, data, new Set()), "孙悟空：八级布隆代持，蕾欧娜先带日炎补重伤。");
  const seen = new Set();
  rememberGuideCopy("卢锡安两星拿霞装，布隆拿肉。孙悟空两星接布隆的肉装。", seen);
  assert.equal(compactGuideParagraph(tank, guFeng, data, seen), "八级蕾欧娜先带日炎补重伤。");
});

test("a shared poster restores an explicit stage selection and keeps earlier board links usable", () => {
  const board = "/guides/lineup?team=board";
  const settings = stages => {
    const url = new URL(posterShareLink(board, "full", stages), "https://test.invalid");
    assert.equal(url.searchParams.get("team"), "board");
    assert.equal(url.searchParams.get("poster"), "1");
    return readPosterShare(url.searchParams.get("posterFormat"), url.searchParams.get("posterStages"));
  };
  assert.deepEqual(settings(["six"]), { format: "full", stageIds: ["six"] });
  assert.deepEqual(settings([]), { format: "full", stageIds: [] });
  assert.deepEqual(settings(undefined), { format: "full", stageIds: undefined });
  assert.deepEqual(readPosterShare("unknown", ["five", "six"]), { format: undefined, stageIds: undefined });
});

test("an equipment-to-guide query keeps the wearer and exact item together and returns to the filtered library", () => {
  assert.deepEqual(guideWearerQuery("金克丝主 C 携带羊刀"), { unit: "金克丝", item: "羊刀", carry: true });
  assert.deepEqual(guideWearerQuery("约里克佩戴狂徒铠甲"), { unit: "约里克", item: "狂徒铠甲", carry: false });
  assert.equal(guideWearerQuery("金克丝主C + 羊刀"), undefined);
  const page = "/items?view=completed&unit=jinx&item=TFT_Item_GuinsoosRageblade&q=鬼索&order=games&exclude=rakan";
  assert.equal(validItemLibraryReturn(page), page);
  assert.equal(validItemLibraryReturn("//evil.invalid/items"), undefined);
  assert.equal(validItemLibraryReturn("/items?view=all&view=completed"), undefined);
});

test("carry search puts the equipped carry ahead of holders, tanks, secondary carries and Thief's Gloves", () => {
  const gear = data.items.filter(item => item.category === "completed" && item.id !== "TFT_Item_ThiefsGloves").slice(0, 3).map(item => item.id);
  const component = data.items.find(item => item.category === "component").id;
  function hit({ id = "pyke", stars = 2, items = gear, label = "主C", sampled = false, transition = false } = {}) {
    return guideUnitMatch({ unitId:id, stars, items }, data.units.find(unit => unit.id === id),
      label ? [{ label, units:[id], text:"配装" }] : [], data.items, { familyCarry:true, transition, sampled });
  }
  assert(hit({ sampled:true }).rank > hit().rank);
  assert(hit().rank > hit({ stars:3 }).rank);
  assert(hit({ id:"ziggs", stars:3 }).rank > hit({ id:"ziggs", stars:2 }).rank);
  assert(hit().rank > hit({ items:[...gear.slice(0,2), component] }).rank);
  for (const next of [{label:"主坦"}, {label:"副C"}, {items:["TFT_Item_ThiefsGloves"]}, {transition:true}]) {
    assert.equal(hit(next).mainCarry, false);
    assert(hit(next).rank < hit().rank);
  }
  assert.equal(hit({label:""}).mainCarry, true);
});

test("rolling level follows board instructions even when the final board has nine units", () => {
  const board = { id:"nine", name:"九人口", notes:"", pieces:[] };
  const section = { primaryTeamId:board.id, blocks:[{ id:"p", type:"text", text:"人口够了就停六追三，九级再补爵士。" }] };
  assert.equal(guideRollLevel(section, board), 6);
  assert.equal(guideRollLevel(section, { ...board, notes:"八级 D 两星烬。" }), 8);
  assert.equal(guideRollLevel({ ...section, blocks:[] }, board), undefined);
  const pyke = { ...section, blocks:[
    { id:"opening", type:"text", text:"八级搜两星男枪和扎克稳血，派克的装备先给奇亚娜。" },
    { id:"strategy", type:"text", text:"打法：速八运营，九级找两星派克。" },
  ] };
  assert.equal(guideRollLevel(pyke, board), 9);
});

test("slow-roll phase buttons resolve to real boards and keep alternate routes separate", () => {
  const board = (id, count) => ({ id, name: id, pieces: Array.from({ length: count }, () => ({ unitId: "ziggs" })) });
  const final = { ...board("00000000-0000-4000-8000-000000000042", 9), webTitle: "九级上限 · 五高能三编舞" };
  const five = board("five", 5);
  const six = board("six", 6);
  const branch = board("branch", 8);
  const branchFive = board("branch-five", 5);
  const teams = [final, five, six, branch, branchFive];
  const stages = [
    { teamId: five.id, name: "5级起搜", notes: "两星吉格斯带一件。", roles: [{ label:"主C", units:["ziggs"] }] },
    { teamId: six.id, name: "6级起搜", notes: "" },
    { teamId: branchFive.id, parentTeamId: branch.id, name: "5级分支", notes: "" },
  ];
  const section = { id:"sample-block-0420", title:"高能流行芬妮&炸弹", primaryTeamId: final.id, teams, blocks: [],
    reroll: { stages, added: [five.id, six.id, branchFive.id], corrected: [], advice: {} } };
  const mainRoute = guideRoute(section, teams, final);
  assert.deepEqual(mainRoute.phases.map(step => step.team.id), ["five", "six", final.id]);
  assert.equal(mainRoute.phases.at(-1).label, "9级上限");
  assert.equal(guideFacets(section, final, data).styleLabel, "1/2费慢搜");
  assert.equal(guideFacets(section, branch, data).styleLabel, undefined);
  assert.deepEqual(guideRoute(section, teams, branchFive).phases.map(step => step.team.id), ["branch-five", "branch"]);
  assert.equal(guideRollLevel(section, six), 6);
  assert.equal(readingNotes(section, five).opening, "两星吉格斯带一件。");
  assert.equal(readingNotes(section, five).roles[0].label, "主C");
  const oldFive = board("old-five", 5);
  const archived = { ...section, teams: [...teams, oldFive], reroll: { ...section.reroll,
    stages: [{ teamId: oldFive.id, equivalentStageId: five.id, name: "5级追三", notes: "" }, ...stages] } };
  assert.deepEqual(guideRoute(archived, archived.teams, final).phases.map(step => step.team.id), ["five", "six", final.id]);
  assert.deepEqual(guideRoute(archived, archived.teams, oldFive).phases.map(step => step.team.id), ["old-five", "six", final.id]);
});

test("published guide variants stay separate from the chronological transition and cap", () => {
  const board = (id, name, size, boardRole) => ({
    id, name, boardRole, notes: "", pieces: Array.from({ length: size }, () => ({ unitId: "xayah" })),
  });
  const eight = board("eight", "8级过渡", 8, "stage");
  const nine = board("nine", "九人口 · 四国风", 9);
  const ten = board("ten", "10级上限", 10, "stage");
  const fortune = board("fortune", "9级 · 女枪", 9, "variant");
  const jazz = board("jazz", "9级 · 双爵士乐", 9, "variant");
  const teams = [nine, eight, fortune, jazz, ten];
  const section = { primaryTeamId: nine.id, teams, blocks: [],
    reroll: { advice: {}, added: [fortune.id, jazz.id, ten.id], corrected: [],
      stages: [eight, fortune, jazz, ten].map(team => ({
        teamId: team.id, parentTeamId: nine.id, name: team.name, boardRole: team.boardRole, notes: team.name + "运营",
      })),
    },
  };
  for (const selected of teams) {
    const route = guideRoute(section, teams, selected);
    assert.deepEqual(route.phases.map(phase => phase.team.id), ["eight", "nine", "ten"]);
    assert.deepEqual(route.choices.map(choice => choice.team.id), ["fortune", "jazz"]);
  }
  assert.equal(readingNotes(section, fortune).opening, "9级 · 女枪运营");
  assert.equal(guideRollLevel(section, ten), undefined);
});

test("ocean Graves keeps its original phases after the Juggernaut boards are moved", () => {
  const snapshot = json("../data/public-preview.json");
  const authored = json("../data/s19-reroll-boards.json");
  const ocean = snapshot.sections.find(section => section.id === "sample-block-0251");
  const oceanPhases = ["00000000-0000-4000-8000-000000000062", "00000000-0000-4000-8000-000000000075", ocean.primaryTeamId];
  assert.deepEqual(guideRoute(ocean, ocean.teams, ocean.team).phases.map(step => step.team.id), oceanPhases);

  const section = snapshot.sections.find(section => section.id === "juggernaut-graves");
  const { stages } = authored.find(entry => entry.sectionId === section.id);
  const teams = section.teams;
  const swap = teams.find(team => team.id.endsWith("0119"));
  const guide = { ...section, reroll: { stages, added: [], corrected: [], advice: {} } };
  const route = guideRoute(guide, teams, swap);
  assert.deepEqual(route.phases.map(phase => phase.team.id),
    [section.primaryTeamId, "00000000-0000-4000-8000-000000001262"]);
  assert.deepEqual(route.choices.map(phase => phase.team.id), [swap.id]);
  assert.ok(ocean.teams.every(board => !teams.some(moved => moved.id === board.id)));
});

test("a ranked family opens its reviewed board and never transfers a missing variant or older season mean to the main board", () => {
  const batch = { seasonId:"S19", patch:"19.1", days:3, updatedAt:"2026-11-21T15:00:00Z", rows:[
    {sectionId:"ziggs", teamId:"jazz", games:1500, mean:4.1},
    {sectionId:"ziggs", teamId:"retired", games:1250, mean:2.1},
    {sectionId:"jhin", teamId:"nine", games:2000, mean:3.0},
  ]};
  const rows = guideFamilyRows(batch, "S19", "ziggs", [teams[1],teams[0]]);
  assert.deepEqual(rows.map(row=>[row.team.id,row.stat.mean]), [["jazz",4.1]]);
  assert.deepEqual(guideFamilyRows(batch,"S20","ziggs",teams), []);
  const jinx = {...batch,rows:[{sectionId:"jinx",teamId:"nine",landingTeamId:"eight",games:16322,mean:4.11}]};
  const boards = [{id:"eight"},{id:"nine"}];
  const family = guideFamilyRows(jinx,"S19","jinx",boards)[0];
  assert.equal(family.team.id,"nine");
  assert.deepEqual(family.boards.map(t => t.id),["eight","nine"]);
  assert.deepEqual(guideFamilyRows(jinx,"S19","jinx",[boards[0]]),[]);
  assert.deepEqual(guideFamilyRows(jinx,"S19","jinx",[boards[1]])[0].boards,[boards[1]]);
  assert.deepEqual(guideFamilyRows({...jinx,rows:[{...jinx.rows[0],games:99}]},"S19","jinx",boards),[]);
  const small = { ...jinx, rows: [], smallSamples: [{ ...jinx.rows[0], games: 99 }] };
  assert.deepEqual(guideFamilyRows(small, "S19", "jinx", boards), []);
  const countOnly = guideFamilyRows(small, "S19", "jinx", boards, { includeSmallSamples: true })[0];
  assert.equal(countOnly.stat.games, 99);
  assert.deepEqual(countOnly.boards, [boards[1]]);
  const variants = [{id:"another-cap"},{id:"new-carry"}];
  const reviewed = {...jinx,rows:[{...jinx.rows[0],sharedTeamIds:["another-cap","retired","eight"]}]};
  assert.deepEqual(guideFamilyRows(reviewed,"S19","jinx",[...variants,...boards])[0].boards.map(t=>t.id),
    ["eight","nine","another-cap"]);
});

test("family performance ranks complete metrics and keeps missing values last in either direction", () => {
  const common = { mean: 4.2, topFourRate: 0.55, winRate: 0.12 };
  const more = { ...common, games: 200, clusterId: "101" };
  const fewer = { ...common, games: 100, clusterId: "103" };
  const earlier = { ...fewer, clusterId: 102 };
  const leader = { ...common, games: 120, mean: 3.8, winRate: 0.2, clusterId: "104" };
  const unknown = { ...common, games: 400, mean: Infinity, topFourRate: 1.1, winRate: null, clusterId: "105" };
  const rank = (metric, direction, totalFinishes) => [unknown, fewer, leader, earlier, more]
    .sort((a, b) => compareGuideFamilyPerformance(a, b, metric, direction, totalFinishes));

  assert.equal(familyMetricValue(more, "pickRate", 1000), 0.2);
  assert.equal(familyMetricValue(more, "pickRate"), null);
  assert.equal(familyMetricValue(more, "pickRate", 0), null);
  assert.equal(familyMetricValue(more, "pickRate", 100), null);
  assert.equal(familyMetricValue(unknown, "topFourRate"), null);
  assert.equal(familyMetricValue(unknown, "winRate"), null);
  assert.deepEqual(rank("mean", "asc"), [leader, more, earlier, fewer, unknown]);
  assert.deepEqual(rank("mean", "desc"), [more, earlier, fewer, leader, unknown]);
  assert.deepEqual(rank("winRate", "desc"), [leader, more, earlier, fewer, unknown]);
  assert.deepEqual(rank("pickRate", "desc", 250), [more, leader, earlier, fewer, unknown]);
});

test("home search normalizes common population, trait and playstyle queries", () => {
  for (const query of ["8人口", "８ 人口", "八级"]) {
    assert.deepEqual(homeGuideFilter(query, data), { kind:"population", value:8 });
  }
  for (const query of ["4古典", "四古典乐", "4 Classical"]) {
    assert.deepEqual(homeGuideFilter(query, data), { kind:"trait", ids:["classical"], value:4 });
  }
  assert.deepEqual(homeGuideFilter("十三星 K/DA", data), { kind:"trait", ids:["k-da"], value:13 });
  assert.deepEqual(homeGuideFilter("速8", data), { kind:"style", value:guideStyleKey("速八运营") });
  assert.equal(homeGuideFilter("八级稳血", data), undefined);
  assert.equal(homeGuideFilter("四古典烬", data), undefined);
  assert.equal(searchPhaseNote({ notes:"八人口备选。先转爵士。" }, "", ""), undefined);
});

test("recommendations compare a single patch window and use the intended roll plan", () => {
  const patch = { build: "6013636", effectiveAt: "2026-11-22T00:53:38Z" };
  const stats = { seasonId: "S19", build: patch.build, updatedAt: "2026-11-22T17:06:44Z", hours: 6 };
  assert.equal(canRankRecommendations(stats, "S19", patch), true);
  assert.equal(canRankRecommendations({ ...stats, hours: 2, rank: "PLATINUM" }, "S19",
    { ...patch, tierFilter: ["PLATINUM"], patchWindowDays: 30 }), false);
  assert.equal(canRankRecommendations({ ...stats, hours: 24 }, "S19", patch), false);
  assert.equal(canRankRecommendations({ ...stats, build: "prior" }, "S19", patch), false);
  assert.equal(canRankRecommendations(stats, "S18", patch), false);
  const hotfix = { ...patch, metaTftPatch: { patch: "19.1", bPatch: "c" } };
  const pbeStats = { ...stats, seasonId: "s19-pbe-19.1", queue: "PBE", patch: "19.1c" };
  assert.equal(canRankRecommendations(pbeStats, pbeStats.seasonId, hotfix), true);
  assert.equal(canRankRecommendations({ ...pbeStats, queue: "1100" }, pbeStats.seasonId, hotfix), false);
  assert.equal(canRankRecommendations({ ...pbeStats, patch: "19.1b" }, pbeStats.seasonId, hotfix), false);
  const liveStats = { ...pbeStats, seasonId: "s19-live-19.1" };
  assert.equal(canRankRecommendations(liveStats, liveStats.seasonId, hotfix), false);
  assert.equal(canRankRecommendations({ ...liveStats, queue: "1100" }, liveStats.seasonId, hotfix), true);
  assert.equal(recommendationGroup("低费慢搜", [1, 2], 6), "reroll");
  assert.equal(recommendationGroup("三费慢搜", [3], 7), "reroll");
  assert.equal(recommendationGroup("速八运营", [4], 8), "fast8");
  assert.equal(recommendationGroup("速九运营", [5], 8), "fast9");
  assert.equal(recommendationGroup("慢搜", [4], 8), undefined);
});

test("archive tiers retain the 100-game display threshold and exact placement cutoff", () => {
  const row = { games: 100, mean: 4.5 };
  assert.equal(recommendationTier(row), "recommended");
  assert.equal(guideDirectoryTier(row, "review"), "review");
  assert.equal(guideDirectoryTier({ ...row, mean: 5.29 }), "secondary");
  assert.equal(guideDirectoryTier(undefined, "conditional"), "review");
  assert.equal(recommendationTier({ ...row, mean: 4.49 }), "recommended");
  assert.equal(recommendationTier({ ...row, mean: 4.503923 }), "secondary");
  assert.equal(recommendationTier({ ...row, mean: 4.85, winRate: 0.149 }), "secondary");
  assert.equal(recommendationTier({ ...row, mean: 4.85, winRate: 0.15 }), "recommended");
  assert.equal(recommendationTier({ ...row, mean: 4.85, winRate: 0.185 }), "recommended");
  for (const missing of [undefined, { ...row, games: 99, winRate: 0.2 }, { ...row, games: 100.1 },
    { ...row, mean: NaN }, { ...row, mean: 0 }, { ...row, mean: 9 }]) {
    assert.equal(recommendationTier(missing), "review");
  }
  assert.equal(formatRecommendationMean(4.5), "4.50");
  assert.equal(formatRecommendationMean(4.503923), "4.504");
  assert.equal(formatRecommendationMean(4.50008), "4.5001");
  assert.equal(formatRecommendationMean(4.5102), "4.51");
});

test("a rolling family batch must match the live edition, queue and patch before grading guides", () => {
  const season = "s19-pbe-19.1.0.5973071";
  const patch = { label: "PBE 19.1a", effectiveAt: "2026-11-22T01:49:44Z" };
  const batch = { seasonId: season, queue: "PBE", patch: "19.1 Nov-20", days: 3, updatedAt: "2026-11-23T09:31:13Z" };
  assert.equal(currentFamilyBatch(batch, season, patch), true);
  for (const changes of [{ seasonId: "s18-pbe" }, { queue: "RANKED" }, { patch: "19.10" },
    { patch: "19.1b" }, { updatedAt: "2026-11-22T00:00:00Z" }, { days: 0 }]) {
    assert.equal(currentFamilyBatch({ ...batch, ...changes }, season, patch), false);
  }
  assert.equal(currentFamilyBatch(batch, season), false);
  assert.equal(currentFamilyBatch(batch, season, { ...patch, seasonId: "s19-live" }), false);
  const live = { ...batch, seasonId: "s19-live", queue: "RANKED", patch: "19.1" };
  assert.equal(currentFamilyBatch(live, live.seasonId, { ...patch, label: "19.1" }), true);
  assert.equal(currentFamilyBatch({ ...live, queue: "PBE" }, live.seasonId, patch), false);
});

test("home recommendations retain the previous verified batch only until 12 hours after rollout", () => {
  const seasonId = "s19-pbe-19.1.0.5973071";
  const patch = { seasonId: "s19-pbe", build: "6018196", label: "PBE 19.1a", effectiveAt: "2026-11-23T19:41:35Z" };
  const previous = { seasonId, queue: "PBE", patch: "19.1 Nov-20", days: 3, updatedAt: "2026-11-23T09:31:13Z" };
  const rollout = Date.parse(patch.effectiveAt);
  const expires = Date.parse("2026-11-24T07:41:35Z");
  assert.equal(previousRecommendationDeadline(previous, seasonId, patch, rollout - 1), undefined);
  assert.equal(previousRecommendationDeadline(previous, seasonId, patch, rollout), expires);
  assert.equal(previousRecommendationDeadline(previous, seasonId, patch, expires - 1), expires);
  assert.equal(previousRecommendationDeadline(previous, seasonId, patch, expires), undefined);
  assert.equal(previousRecommendationDeadline({ ...previous, queue: "RANKED" }, seasonId, patch, rollout), undefined);

  const refreshed = { ...previous, updatedAt: "2026-11-24T01:05:32Z" };
  assert.equal(currentFamilyBatch(refreshed, seasonId, patch), true);
  assert.equal(currentRecommendationEvidence(refreshed, seasonId, patch), false);
  assert.equal(previousRecommendationDeadline(refreshed, seasonId, patch, rollout), undefined);
  const verified = { ...refreshed, build: "6018196", patch: "19.1b" };
  assert.equal(currentRecommendationEvidence(verified, seasonId, patch), true);
  const mixed = { ...verified, spansBuilds: true };
  assert.equal(currentFamilyBatch(mixed, seasonId, patch), true);
  assert.equal(currentRecommendationEvidence(mixed, seasonId, patch), false);
  assert.equal(currentRecommendationEvidence(mixed, seasonId, patch, mixed.patch), true);
  assert.equal(currentRecommendationEvidence(mixed, seasonId, patch, "19.1c"), false);
  assert.equal(currentRecommendationEvidence({ ...mixed, build: "6014015" }, seasonId, patch, mixed.patch), false);
  assert.equal(currentRecommendationEvidence({ ...verified, build: "6014015" }, seasonId, patch), false);
  assert.equal(currentRecommendationEvidence({ ...verified, updatedAt: previous.updatedAt }, seasonId, patch), false);
  const fullWindow = { ...refreshed, updatedAt: "2026-11-27T01:05:32Z" };
  assert.equal(currentRecommendationEvidence(fullWindow, seasonId, patch), true);
});

test("home shared filters keep the first usable text and ignore malformed option values", () => {
  assert.deepEqual(parseGuideFilters({q:["  ", " 烬 ", "艾希"], view:["hero-augments", "regular"], sort:"mean", cost:"7", from:"discarded"}), {
    q:"烬", view:"hero-augments", sort:"mean", cost:"7", category:undefined, style:undefined,
  });
  assert.equal(parseGuideFilters({q:" ".repeat(3)+"啊".repeat(80), cost:"7.5"}).q.length,60);
  const compound = "八级 + 排除艾希 + 排除琴女 + 排除天使 + 排除阿狸 + 排除金克丝 + 排除安妮 + 排除提莫 + 排除阿木木 + 排除洛";
  assert.equal(parseGuideFilters({ q: compound }).q, compound);
  assert.equal(parseGuideFilters({ cost:"7.5", sort:"unknown" }).cost, undefined);
  assert.equal(parseGuideFilters({ sort:"unknown" }).sort, undefined);
});

test("archive filters migrate old links without assigning today's tier from a Feishu folder", () => {
  assert.equal(parseGuideFilters({category:"次选成熟阵容"}).category, "次选");
  assert.equal(parseGuideFilters({category:"高费阵容"}).style, "高费运营");
  assert.equal(parseGuideFilters({category:"慢搜阵容",style:"95"}).style, "95");
  assert.equal(parseGuideFilters({category:"纹章阵容",q:"芬妮"}).q, "芬妮 + 纹章");
  assert.equal(parseGuideFilters({category:"英雄强化阵容"}).view, "hero-augments");
  const fallback = parseGuideFilters({category:"连胜成型阵容",q:"霞",cost:"5"});
  assert.equal(fallback.sort, "category");
  assert.equal(fallback.q, "霞");
  assert.equal(fallback.cost, "5");
  assert.equal(fallback.category, undefined);
  assert.equal(parseGuideFilters({category:"自定义旧目录"}).category, undefined);
});

function homeRoute(group, id, mean, games = 500, sectionId = id) {
  const rating = { sectionId, teamId: id, name: id };
  if (mean !== undefined) Object.assign(rating, { mean, games, url: "https://example.com/sample" });
  return { group, familyId: id, rating };
}

test("data recommendations use current metrics, not owner order, and shrink noisy results", () => {
  const route = (id, mean, topFourRate, winRate, games = 5000) => {
    const row = homeRoute("fast8", id, mean, games);
    return { ...row, rating: { ...row.rating, topFourRate, winRate } };
  };
  const close = route("close", 4.22, .59, .14);
  const at = route("threshold", 4.30, .60, .125);
  const before = route("rounded", 4.30, .59999, .125);
  // Sample size and win rate still matter. Only the raw
  // threshold gives the second team the edge over its near neighbour.
  const lead = (candidate, mode = "auto") => selectDataRecommendations([close, candidate], mode)[0];
  assert.equal(lead(before).rating.teamId, "close");
  assert.equal(lead(at).rating.teamId, "threshold");
  assert.equal(lead(at).dataTier, recommendationScore(at.rating).tier);
  assert.equal(lead(at, "win").rating.teamId, "close");
  assert.equal(lead(before, "top4").rating.teamId, "rounded");
  assert.equal(lead(route("small", 4.30, .60, .125, 500)).rating.teamId, "close");
  assert.equal(lead({ ...at, decision: { status: "review" } }).rating.teamId, "close");
  const balanced = route("balanced", 4.02, .57, .15);
  const steady = route("steady", 4.24, .60, .10);
  const winner = { ...route("winner", 4.34, .51, .20), override: "pin", position: 0, decision: { tier: "S+" } };
  const noisy = route("noisy", 3.8, .68, .25, 499);
  const pool = [winner, steady, noisy, balanced];
  for (const mode of ["auto", "top4", "win"]) {
    assert.deepEqual(selectDataRecommendations([noisy], mode), []);
    assert.equal(selectDataRecommendations([{ ...noisy, rating: { ...noisy.rating, games: 500 } }], mode).length, 1);
  }
  const original = structuredClone(pool);
  const first = mode => selectDataRecommendations(pool, mode)[0];
  assert.equal(first("auto").rating.teamId, "balanced");
  assert.equal(first("top4").rating.teamId, "steady");
  assert.equal(first("win").rating.teamId, "winner");
  assert.equal(first("auto").dataTier, "S");
  assert.equal(first("win").dataTier, recommendationScore(winner.rating).tier);
  assert.deepEqual(pool, original);
  assert.equal(first("win").rating.winRate, .20);
  pool[2] = route("noisy", 3.8, .68, .25, 6000);
  assert.equal(first("auto").rating.teamId, "noisy");
  assert.equal(recommendationScore({ ...steady.rating, mean: 4.40, games: 500 }).tier, "B");
  for (const invalid of [{ games: 499 }, { mean: 4.4001 }, { topFourRate: undefined },
    { topFourRate: 1.2 }, { winRate: .7 }, { winRate: null }, { winRate: NaN }]) {
    assert.equal(recommendationScore({ ...steady.rating, ...invalid }), undefined);
  }
});

test("首页推荐提高前四率权重，千场以下额外折减优势，不抬高负分", () => {
  const score = (games, rates = {}) => recommendationScore({
    ...homeRoute("fast8", "steady", 4.3, games).rating, topFourRate: .6, winRate: .15, ...rates,
  });
  // Raw advantages: .2 places, 10 pp top four, 2.5 pp wins.
  const raw = { auto: .27, top4: .10, win: .025 };
  for (const games of [500, 999, 1000, 1001, 5000]) {
    const expected = games / (games + 500) * (games < 1000 ? Math.sqrt(games / 1000) : 1);
    for (const key of Object.keys(raw)) assert.ok(Math.abs(score(games)[key] - raw[key] * expected) < 1e-12);
  }
  assert.ok(score(1000).auto > score(1000, { mean: 4.2, topFourRate: .55 }).auto);
  assert.ok(Math.abs(score(500, { winRate: .1 }).win + .0125) < 1e-12);
  assert.ok(Math.abs(score(500, { topFourRate: .48 }).top4 + .01) < 1e-12);
});

test("data recommendations honor vetoes, family deduplication and automatic limits", () => {
  const make = (id, extra = {}) => {
    const route = homeRoute("reroll", String(id), 4 + id / 100, 8000);
    return { ...route, rating: { ...route.rating, topFourRate: .55, winRate: .15 }, ...extra };
  };
  const valid = make(1, { systemCore: "approved", guideFamily: "shared", group: "featured", defaultGroup: "fast8" });
  const chosen = selectDataRecommendations([make(0, { override: "exclude" }), make(0, { decision: { status: "review" } }),
    make(0, { decision: { status: "avoid" } }), make(0, { systemCore: true }), valid,
    make(2, { guideFamily: "shared" }), make(3, { relatedFamilyIds: ["1"] })], "auto");
  assert.deepEqual(chosen.map(row => [row.rating.teamId, row.group]), [["1", "fast8"]]);
  const many = Array.from({ length: 20 }, (_, i) => make(i, {
    group: i < 10 ? "reroll" : i < 15 ? "heroAugment" : "fast9", override: "include",
  }));
  const limited = selectDataRecommendations(many, "auto");
  assert.equal(limited.length, 12);
  assert.equal(limited.filter(row => row.group === "reroll").length, 8);
  assert.equal(limited.filter(row => row.group === "heroAugment").length, 2);
  assert.equal(guideNavigationHref("/", parseGuideFilters({ rec: "win", rating: "A" })), "/?rec=win&rating=A");
  assert.equal(parseGuideFilters({ rec: "unrecognized" }).rec, undefined);
  assert.equal(parseGuideFilters({ rec: "manual", rating: "A" }).rec, undefined);
  assert.equal(parseGuideFilters({ rec: "manual", rating: "A" }).rating, "A");
});

test("home uses the exact 4.40 cutoff, leaving the archive tier at 4.50 and accepting a short list", () => {
  const borderline = homeRoute("fast8", "borderline", 4.40, 500);
  const roundDown = homeRoute("fast8", "rounding", 4.4008);
  const shortSample = homeRoute("fast8", "short", 4.05, 499);
  assert.equal(hasHomeRecommendationSample(shortSample.rating), true);
  const weak = homeRoute("reroll", "weak", 4.42);
  const highCap = { ...homeRoute("fast9", "high-cap", 4.85, 10000), rating: { ...homeRoute("fast9", "high-cap", 4.85, 10000).rating, winRate: 0.185 } };
  const best = homeRoute("reroll", "best", 3.91);
  assert.deepEqual(selectRecommendationRoutes([borderline, roundDown, shortSample, weak, highCap, best]), [best, borderline]);
  assert.equal(recommendationTier(roundDown.rating), "recommended");
  assert.equal(recommendationTier(weak.rating), "recommended");
  assert.equal(recommendationTier(highCap.rating), "recommended");
});

test("combined recommendations keep score order and merge only explicit owner additions", () => {
  const best = { ...homeRoute("fast8", "best", 4.3), guideFamily: "one" };
  const next = homeRoute("fast8", "next", 4.1);
  const unranked = homeRoute("fast8", "no-rates", 3.7);
  const extra = { ...homeRoute("fast8", "manual"), override: "include" };
  const pin = { ...homeRoute("fast8", "pin"), override: "pin" };
  const moved = { ...next, position: 2, override: "include" };
  const variant = { ...homeRoute("featured", "chosen"), guideFamily: "one", override: "include" };
  const candidates = [next, unranked, best];
  assert.deepEqual(selectRecommendationRoutes(candidates, [best, next]), [best, next]);
  assert.deepEqual(selectRecommendationRoutes([...candidates, extra, pin], [best, next]), [pin, best, next, extra]);
  assert.deepEqual(selectRecommendationRoutes([best, moved, extra], [best, next]), [best, moved, extra]);
  assert.deepEqual(selectRecommendationRoutes([...candidates, variant], [best, next]), [variant, next]);
  assert.deepEqual(selectRecommendationRoutes([unranked, extra], []), [extra]);
});

test("home selection adds manual recommendations on top of the twelve automatic slots", () => {
  const reroll = [homeRoute("reroll", "reroll-b", 4.21), homeRoute("reroll", "reroll-a", 4.20)];
  const fastEight = Array.from({ length: 12 }, (_, i) => homeRoute("fast8", "eight-" + i, 3.90 + i / 100));
  const fastNine = [homeRoute("fast9", "nine-a", 4.22), homeRoute("fast9", "nine-b", 4.24)];
  const augments = Array.from({ length: 3 }, (_, i) => homeRoute("heroAugment", "augment-" + i, 3.80 + i / 100));
  const regular = [...reroll, ...fastEight, ...fastNine].reverse();
  assert.deepEqual(selectRecommendationRoutes(regular), [reroll[1], reroll[0], ...fastEight.slice(0, 8), ...fastNine]);
  const rows = [...regular, ...augments];
  assert.deepEqual(selectRecommendationRoutes(rows), [reroll[1], reroll[0], ...fastEight.slice(0, 8), ...augments.slice(0, 2)]);
  const manual = { ...homeRoute("reroll", "manual"), override: "include" };
  assert.deepEqual(selectRecommendationRoutes([manual, ...rows]),
    [reroll[1], reroll[0], manual, ...fastEight.slice(0, 8), ...augments.slice(0, 2)]);
  const scoredManual = { ...fastEight[8], override: "include", position: 9 };
  const moved = { ...fastEight[1], group: "fast9", defaultGroup: "fast8", override: "include", position: 1 };
  assert.deepEqual(selectRecommendationRoutes([...rows, scoredManual]).map(row => row.rating.teamId),
    [reroll[1], reroll[0], ...fastEight.slice(0, 9), ...augments.slice(0, 2)].map(row => row.rating.teamId));
  const reclassified = selectRecommendationRoutes([...rows.filter(row => row !== fastEight[1]), moved]);
  assert.equal(reclassified.length, 12);
  assert.equal(reclassified.find(row => row.rating.teamId === moved.rating.teamId).group, "fast9");
});

test("home chooses the strongest branch for one guide slot and breaks ties by games then cluster ID", () => {
  const guides = "sample-block-0251";
  const ocean = homeRoute("fast8", "429028", 4.23, 15000, guides);
  const juggernaut = homeRoute("fast8", "429016", 4.38, 3600, guides);
  const other = homeRoute("fast8", "429002", 4.23, 15000);
  assert.deepEqual(selectRecommendationRoutes([ocean, juggernaut, other]), [other, ocean]);

  const stronger = { ...juggernaut, rating: { ...juggernaut.rating, mean: 4.05 } };
  assert.deepEqual(selectRecommendationRoutes([ocean, stronger, other]), [stronger, other]);
  const moreGames = { ...juggernaut, rating: { ...juggernaut.rating, mean: 4.23, games: 15001 } };
  assert.deepEqual(selectRecommendationRoutes([ocean, other, moreGames]), [moreGames, other]);

  const sharedBoard = { ...other, rating: { ...other.rating, sectionId: "other", teamId: "429028", mean: 4.44 }, override: "include" };
  assert.deepEqual(selectRecommendationRoutes([ocean, sharedBoard]), [ocean]);
});

test("owner exceptions pin a branch, reject excluded boards, and display manual cards after scored cards", () => {
  const auto = homeRoute("fast8", "automatic", 3.85);
  const excluded = { ...homeRoute("fast8", "excluded", 3.70), override: "exclude" };
  const alternatePin = { ...homeRoute("fast8", "pinned-branch", 4.42, 340, "automatic"), override: "pin", pinOrder: 2 };
  const manualPin = { ...homeRoute("fast8", "manual-pin"), override: "pin", pinOrder: 1 };
  const included = { ...homeRoute("fast8", "manual-include"), override: "include" };
  const manualSameSection = { ...homeRoute("fast8", "manual-same", undefined, undefined, "automatic"), override: "include" };
  const small = { ...homeRoute("fast8", "small-sample", 4.12, 99), override: "include" };
  const independentlyScored = homeRoute("fast8", "scored", 3.90);
  assert.deepEqual(selectRecommendationRoutes([manualSameSection, excluded, auto]), [auto]);
  assert.deepEqual(selectRecommendationRoutes([included, excluded, auto, small, independentlyScored, alternatePin, manualPin]),
    [manualPin, alternatePin, independentlyScored, included, small]);
  assert.equal(hasHomeRecommendationSample(small.rating), false);
  assert.equal(hasHomeRecommendationSample(alternatePin.rating), true);
});

test("an owner placement selects the chosen branch and reserves its group position", () => {
  const automatic = homeRoute("fast8", "default-branch", 3.75, 500, "shared-guide");
  const manual = { ...homeRoute("fast8", "selected-board", 4.69, 500, "shared-guide"), override: "include", position: 2 };
  const others = Array.from({ length: 8 }, (_, i) => homeRoute("fast8", "auto-" + i, 3.90 + i / 100));
  assert.deepEqual(selectRecommendationRoutes([automatic, manual, ...others]),
    [others[0], manual, ...others.slice(1, 7)]);
  const only = { ...manual, position: 8 };
  const nine = homeRoute("fast9", "nine", 4.20);
  assert.deepEqual(selectRecommendationRoutes([only, others[0], nine]), [others[0], only, nine]);
});

test("the authoring-only introduction stays off the home index, and an introduction with reader content stays visible", () => {
  const editorTemplate = {
    id: "p",
    type: "text",
    text: "在本篇文档维护 S19 阵容推荐。一级标题用于分类，二级标题用于阵容，三级标题用于变种与运营说明。网页同步后先进入草稿，预览并发布后才对访客可见。",
  };
  const section = { id: "introduction", title: "资料说明", blocks: [editorTemplate] };
  assert.equal(isAuthoringIntroduction(section), true);
  assert.equal(isAuthoringIntroduction({ ...section, blocks: [...section.blocks, { id: "changes", type: "text", text: "更新了艾希的解锁条件。" }] }), false);
});

test("the author's primary survives reordered Feishu blocks and a Bard search links to the matching variant", () => {
  const ordered = primaryFirst(teams, "nine");
  assert.deepEqual(ordered.map(t => t.id), ["nine","jazz"]);
  assert.deepEqual(matchGuideTeams(ordered,data,"巴德").map(t => t.id), ["jazz"]);
  assert.deepEqual(matchGuideTeams(ordered,data,"Ziggs").map(t => t.id), ["nine","jazz"]);
  assert.equal(primaryFirst(teams,"missing")[0].id,"jazz");
  const section = {id:"x", blocks:[{type:"columns",children:[{id:"p",type:"text",text:"改后的原段落"}]}],summaryBlockId:"p"};
  assert.equal(sourceSummary(section),"改后的原段落");
  assert.equal(sourceSummary({...section,summaryBlockId:"moved"}),undefined);
  const faceted = {...section,blocks:[{id:"s",type:"text",text:"打法：慢搜"},{id:"c",type:"text",text:"主C：吉格斯"}]};
  assert.deepEqual(guideFacets(faceted,teams[0],data),{style:"慢搜",styleLabel:"1费慢搜",costs:[1]});
});

test("the equipped carry's own route determines the label, even on a higher-population variant", () => {
  const main = { id:"main", name:"8级四保镖", pieces:[{ unitId:"renata-glasc" }] };
  const branch = { id:"branch", name:"8级六保镖", pieces:[{ unitId:"renata-glasc" }, { unitId:"jax" }, { unitId:"nasus" }] };
  const guide = { id:"guide", primaryTeamId:main.id, teams:[main, branch], blocks:[
    { id:"strategy", type:"text", text:"打法：低费慢搜。" },
    { id:"loadout", type:"text", text:"棋盘配装 · 8级六保镖\n主C：烈娜塔·戈拉斯克。蓝霸符。\n副C：贾克斯。泰坦的坚决。\n主坦：内瑟斯。石像鬼石板甲。" },
  ] };
  assert.equal(guideStrategyLabel(guide, branch, data, main), "2费慢搜");
  assert.deepEqual(guideFacets(guide, branch, data).costs, [2]);

  const board = { id:"00000000-0000-4000-8000-000000000104", pieces:[{ unitId:"xayah" }] };
  const fast = { blocks:[{ id:"strategy", type:"text", text:"打法：速九运营。" }] };
  assert.equal(guideStrategyLabel(fast, board, data, board), "9级成型");
});

test("an authored mixed-cost slow roll keeps its label and the actual main carry's cost", () => {
  const board = { id: "main", pieces: [{ unitId: "qiyana" }, { unitId: "evelynn" }] };
  const guide = { id: "guide", primaryTeamId: board.id, teams: [board], blocks: [
    { id: "strategy", type: "text", text: "打法：2/3费慢搜" },
    { id: "carry", type: "text", text: "主C：奇亚娜" },
  ] };
  assert.equal(guideStrategyLabel(guide, board, data, board), "2/3费慢搜");
  assert.deepEqual(guideFacets(guide, board, data).costs, [2]);
});

test("the playstyle remains the same when a ranking uses its own guide title", () => {
  const guide = { id: "zeri", blocks: [{ id: "style", type: "text", text: "打法：速九运营。" }] };
  const tag = guidePlaystyle(guide);
  assert.equal(tag, "95");
  assert.equal(guideTitleWithoutPlaystyle("双电子泽丽 · 95", tag), "双电子泽丽");
  assert.equal(guideTitleWithoutPlaystyle("双电子泽丽", tag), "双电子泽丽");
  assert.equal(guidePlaystyle({ ...guide, title: "示例阵容95", blocks: [] }), undefined);
  assert.equal(parseGuideFilters({ style: "速九运营" }).style, tag);
  assert.deepEqual(homeGuideFilter("95", data), homeGuideFilter("速九", data));
  assert.deepEqual(homeGuideFilter("赌狗", data), homeGuideFilter("慢搜", data));
});

test("opening search distinguishes a two-star transition board from an equipped end board or author advice", () => {
  const carry = { unitId: "samira", stars: 2, items: [] };
  const transition = { pieces: [carry], notes: "七级补烈娜塔。两星莎弥拉带烬装。" };
  const wrongStar = { pieces: [{ ...carry, stars: 1 }], notes: "只上一星莎弥拉。" };
  for (const query of ["二星莎弥拉", "两星莎弥拉", "２ 星 莎弥拉", "莎弥拉★★", "★★ Samira"]) {
    const search = openingSearch(query, data);
    assert.equal(matchOpeningSearch(search, transition, "", [], true).rank, 4);
    assert.equal(matchOpeningSearch(search, transition, "", [], false).rank, 3);
    assert.equal(matchOpeningSearch(search, wrongStar, "", [], true).rank, 0);
    const declared = matchOpeningSearch(search, wrongStar, "", ["开局能用两星莎弥拉打工。"], false);
    assert.equal(declared.rank, 2);
    assert.equal(declared.context, "开局能用两星莎弥拉打工。");
  }
  assert.equal(openingSearch("巴德", data), undefined);
  assert.equal(openingSearch("羊刀", data), undefined);
  assert.equal(openingSearch("救生员", data), undefined);
  assert.equal(searchPhaseNote(transition, "两星莎弥拉带烬装。", ""), "七级补烈娜塔。");
});

test("hero nicknames match archived boards and star filters by unit ID", () => {
  const snapshot = { ...data, units: data.units.map(unit => ({ ...unit, aliases: [] })) };
  const examples = [["岩雀", "taliyah"], ["米老鼠", "smeech"], ["瞎子", "lee-sin"], ["奥巴马", "lucian"], ["ez", "ezreal"], ["亚飞", "aphelios"]];
  const boards = examples.map(([, unitId]) => ({ name: "成型", pieces: [{ unitId, stars: 2 }] }));
  for (const [index, [nickname, unitId]] of examples.entries()) {
    assert.deepEqual(matchGuideTeams(boards, snapshot, nickname), [boards[index]]);
    const search = openingSearch("两星" + nickname, snapshot);
    assert.deepEqual(search.unitIds, [unitId]);
    assert.equal(matchOpeningSearch(search, boards[index], "", [], false).rank, 3);
  }
});

test("an emblem search uses a held emblem or a stated opening requirement, without matching a natural trait", () => {
  const badge = { id: "e-kda", name: "K/DA纹章", traitId: "k-da" };
  const search = openingSearch("KDA 转职", { ...data, items: [...data.items, badge] });
  const normal = { pieces: [{ unitId: "seraphine", items: [] }], notes: "开七星 K/DA。" };
  assert.equal(matchOpeningSearch(search, normal, "没有 K/DA 纹章也能走。", [], false).rank, 0);
  const author = matchOpeningSearch(search, normal, "有 K/DA 纹章再走。", ["注意牌量。"], false);
  assert.equal(author.rank, 2);
  assert.equal(author.context, "有 K/DA 纹章再走。");
  const equipped = { ...normal, pieces: [{ unitId: "seraphine", items: [badge.id] }] };
  assert.equal(matchOpeningSearch(search, equipped, "", [], false).rank, 3);
});

test("the Hyperpop heat advice stays on its original route without becoming the eight-player Jazz board", () => {
  const main = {
    id: "00000000-0000-4000-8000-000000000042",
    name: "五高能三编舞 · 九人口主阵容",
    notes: "九人口主阵容按参考图摆位、配装。三星可酷伯单顶，二星斯维因和盖伦站第二排，底排依次为吉格斯、萨勒芬妮、提莫、崔丝塔娜、璐璐、奈德丽。八人口先用前八人，累计 900 热力后买到一星提莫即可开五高能，九人口补奈德丽开三编舞。九人口成型目标为两星提莫，盖伦、奈德丽按一星展示。",
  };
  const jazz = {id:"00000000-0000-4000-8000-000000000098", name:"备选 · 三爵士吉格斯"};
  const section = {id:"sample-block-0420", team: main, blocks:[
    {id:"heading",type:"text",label:true,text:"解锁与搜牌"},
    {id:"rolling",type:"text",text:"五级慢搜吉格斯、可酷伯。六级上四高能、芬妮、斯维因。"},
    {id:"heat",type:"text",text:"到 900 热力开提莫。"},
    {id:"transition",type:"text",text:"八级热力没满先放加里奥，提莫一星到手就换上。"},
  ]};
  const { phases } = guideRoute(section, [main,jazz], main);
  assert.match(phases.find(step => step.label === "六级慢搜").text,/六级上四高能/);
  const heat = phases.find(step => step.label === "八级等提莫");
  assert.match(heat.text,/900 热力.*加里奥/);
  assert.equal(heat.team, undefined);
  const end = phases.find(step => step.label === "9级上限");
  assert.equal(end.team, main);
  assert.equal(end.text, "九级补奈德丽开三编舞。");
  assert.equal(guideRoute(section, [main,jazz], jazz), undefined);

  const updated = { ...main, notes: "成型后留一张提莫换站位。" };
  assert.equal(guideRoute(section, [updated, jazz], updated).phases.at(-1).text, updated.notes);
});

test("the Hyperpop main board uses the author's current carries in order; its Jazz variant keeps its own roles", () => {
  const main = {
    id: "00000000-0000-4000-8000-000000000042",
    pieces: ["ziggs", "seraphine", "nidalee", "teemo"].map(unitId => ({ unitId })),
  };
  const jazz = { id: "00000000-0000-4000-8000-000000000098", pieces: [{ unitId: "ziggs" }] };
  const source = {
    id: "sample-block-0420",
    primaryTeamId: main.id,
    blocks: [
      { type: "text", id: "sample-block-0418", text: "前期先给已升两星的输出位合装。" },
      { type: "text", id: "sample-block-0169", text: "爵士阵容把法装给吉格斯。" },
    ],
  };
  assert.equal(readingNotes(source, main, data).roles[0].label, "前期输出");
  const current = { ...source, blocks: [...source.blocks,
    { type: "text", id: "new-author-paragraph", text: "主C：萨勒芬妮、吉格斯。谁先两星谁先拿装备。" },
  ] };
  assert.deepEqual(readingNotes(current, main, data).roles[0], {
    label: "主C", units: ["seraphine", "ziggs"], text: "谁先两星谁先拿装备。",
  });
  const alt = readingNotes(current, jazz, data);
  assert.deepEqual(alt.roles.find(role => role.label === "主输出")?.units, ["ziggs"]);
  assert.ok(alt.roles.every(role => !role.units.includes("seraphine")));
});

test("a guide lists equipped carries and tanks before fillers, using its own board and the author's carry order", () => {
  const piece = (unitId, position, items = []) => ({ instanceId: unitId, unitId, position, stars: 2, items });
  const built = ["one", "two", "three"];
  const main = { pieces: [
    piece("kennen", 0), piece("swain", 3, built), piece("ziggs", 23, ["one"]),
    piece("lulu", 21, ["one"]), piece("teemo", 22, built), piece("seraphine", 25, built),
  ] };
  const roles = [
    { label: "主坦", units: ["swain"], text: "" },
    { label: "主C", units: ["seraphine", "ziggs"], text: "" },
  ];
  const order = team => guideRoster(team, data, roles).map(member => member.unit.id);
  const stored = main.pieces.map(member => member.instanceId);
  assert.deepEqual(order(main), ["seraphine", "ziggs", "swain", "teemo", "lulu", "kennen"]);
  assert.deepEqual(main.pieces.map(member => member.instanceId), stored);
  const variant = { pieces: [piece("ziggs", 25), piece("swain", 0), piece("lulu", 24, built), piece("teemo", 20, ["one"])] };
  assert.deepEqual(order(variant), ["lulu", "teemo", "swain", "ziggs"]);
});

test("the selected board uses its own Feishu loadout, and the homepage keeps the operations summary", () => {
  const final = { id: "final", name: "八级", pieces: [{ unitId: "ziggs" }, { unitId: "seraphine" }] };
  const stage = { ...final, id: "stage", name: "五级" };
  const section = { id: "guide", primaryTeamId: final.id, blocks: [
    { id: "ops", type: "text", text: "八级准备成型。" },
    { id: "general", type: "text", text: "主C：吉格斯。物理装。" },
    { id: "equip", type: "text", text: "棋盘配装 · 八级\n主C：萨勒芬妮。青龙刀。\n功能装：吉格斯。日炎斗篷重伤。" },
    { id: "earlier", type: "text", text: "棋盘配装 · 五级\n主C：吉格斯。轻语。\n功能装：吉格斯。轻语破甲。" },
  ] };
  assert.deepEqual(readingNotes(section, final, data).roles.map(role => role.units), [["seraphine"], ["ziggs"]]);
  assert.equal(readingNotes(section, stage, data).roles[1].text, "轻语破甲。");
  assert.equal(readingNotes(section, final, data).opening, "八级准备成型。");
  assert.deepEqual(guideFacets(section, final, data).costs, [2]);
});

test("the verified PBE counts copper at the current tier, respects star masks and filters Jazz separately", () => {
  const roster = ["ziggs","neeko","lucian","tristana","jax","alune","mel","leona"];
  const indices = ids => ids.map(id => meta.units.findIndex(unit => unit.id === id));
  const counts = (ids,mask) => comboTierCounts(indices(ids),mask,meta.units,tiers);
  assert.equal(counts(roster,2).bronze.length,11);
  assert.equal(counts(roster,2).jazz,false);
  assert.equal(counts(roster,0).bronze.length,10);
  const jazz = roster.map(id => id === "jax" ? "bard" : id);
  assert.equal(counts(jazz,2).jazz,true);
  assert.equal(counts(jazz,2).bronze.length,11);
  const members = Array.from({length:3}, () => ({siteTraits:["jazz","edm","beatmaster"]}));
  assert.deepEqual(comboTierCounts([0,1],0,members,tiers).bronze,["jazz"]);
  assert.deepEqual(comboTierCounts([0,1,2],0,members,tiers).bronze,[]);
});

test("bold phase labels preserve variant text after outline cleanup", () => {
 const main = {id:"main",name:"主阵",pieces:[]};
 const variant = {id:"jazz",name:"三爵士吉格斯",pieces:[]};
 const section = {id:"guide",primaryTeamId:"main",teams:[main,variant],
   generatedRegions:{jazz:{textId:"caption",imageId:"image"}},
   blocks:[
    {id:"intro",type:"text",text:"主阵先给芬妮装。"},
    {id:"caption",type:"text",label:true,text:"三爵士标题图文"},
    {id:"image",type:"image",imageToken:"png"},
    {id:"main-tip",type:"text",text:"低费慢搜。"},
    {id:"phase",type:"text",label:true,text:"三爵士吉格斯"},
    {id:"note",type:"text",text:"没解锁芬妮可以转爵士。"},
  ]};
 assert.deepEqual(guideBody(section,variant).current.map(block=>block.id),["phase","note"]);
 assert.ok(guideBody(section,main).current.some(block=>block.id==="main-tip"));
 assert.equal(readingNotes(section,variant).opening,"没解锁芬妮可以转爵士。");
 assert.deepEqual(readingNotes(section,variant).shortcuts,[{label:"三爵士吉格斯",blockId:"phase"}]);
});

test("the empty edit callouts stay private but staffed notes can be read", () => {
 const callout = (id,title,text) => ({
   id,type:"quote",children:[{id:id+"-label",type:"text",text:title},{id:id+"-body",type:"text",text}],
 });
 const section = {id:"introduction",title:"资料说明",blocks:[
   callout("brief","更新预览","待编辑"),callout("meta","环境观察","（待编辑）"),
 ]};
 assert.equal(isEditorialSection(section),true);
 assert.equal(isEditorialSection({...section,blocks:[callout("brief","更新预览","现已进入版本 19.1。")]}),false);
});

test("phase headings and separately named variants select only the relevant operating paragraphs", () => {
  const jazz = {id:"jazz", name:"三爵士吉格斯", pieces:[]};
  const high = {id:"high", name:"高能流行", pieces:[]};
  const transition = {id:"six", name:"六级慢搜", pieces:[]};
  const section = {id:"s", primaryTeamId:high.id, teams:[high,jazz,transition], blocks:[
    {id:"main",type:"text",text:"芬妮先接装。"},
    {id:"step",type:"heading",text:"6级留牌"},
    {id:"six-tip",type:"text",text:"吉格斯两星就能稳血。"},
    {id:"alt",type:"heading",text:"三爵士吉格斯"},
    {id:"alt-tip",type:"text",text:"没解锁芬妮可以转爵士。"},
  ]};
  assert.deepEqual(guideBody(section,jazz).current.map(block => block.id),["alt","alt-tip"]);
  assert.deepEqual(guideBody(section,transition).current.map(block => block.id),["step","six-tip"]);
  assert.deepEqual(guideBody(section,high).current.map(block => block.id),["main"]);
  assert.equal(readingNotes(section,jazz).opening,"没解锁芬妮可以转爵士。");
});

test("a phase can use its public board title and share only explicitly common advice", () => {
  const main = { id: "main", name: "九级 · 成型", pieces: [] };
  const stage = { id: "stage", name: "八级 · 过渡", webTitle: "8级 · 先开双经纪", pieces: [] };
  const variant = { id: "variant", name: "八级 · 爵士", pieces: [] };
  const section = { id: "guide", teams: [main, stage, variant], blocks: [
    { id: "main-tip", type: "text", text: "九级找两星。" },
    { id: "common", type: "heading", text: "通用运营" },
    { id: "common-tip", type: "text", text: "两星再交装。" },
    { id: "stage-label", type: "heading", text: "八人口 · 先开双经纪" },
    { id: "stage-tip", type: "text", text: "拉露恩到手就上。" },
    { id: "variant-label", type: "heading", text: "八级 · 爵士" },
    { id: "variant-tip", type: "text", text: "有史密奇再转。" },
  ] };
  assert.deepEqual(guideBody(section, stage).current.map(block => block.id),
    ["common", "common-tip", "stage-label", "stage-tip"]);
  assert.equal(readingNotes(section, stage).opening, "拉露恩到手就上。");
});

test("Draven's Juggernaut boards omit the original route's exclusive advice", () => {
  const section = json("../data/public-preview.json").sections.find(entry => entry.id === "sample-block-1020");
  const oldBoards = new Set(["00000000-0000-4000-8000-000000001158", "2c797a5f-2ed1-442c-86b9-f2fe48f39526"]);
  const exclusiveAdvice = ["sample-block-1020-step-1", "sample-block-1020-step-2", "sample-block-1020-step-3"];
  const newBoards = ["309fc538-9e63-43f5-a1b6-1472c320f278", "2a56c741-65df-4714-8ad9-459dd6ecc00d"];
  for (const id of [...oldBoards, ...newBoards]) {
    const board = section.teams.find(team => team.id === id);
    assert.ok(board, id);
    const { current, shared } = guideBody(section, board);
    const oldRoute = oldBoards.has(id);
    assert.equal(current.some(block => /开 7 K\/DA/.test(block.text ?? "")), oldRoute);
    for (const id of exclusiveAdvice) assert.equal(shared.has(id), oldRoute);
    assert.ok(shared.has("sample-block-1020-adjustment"), board.name);
    if (!oldRoute) assert.ok(current.some(block => block.id.startsWith("sample-block-1020-juggernaut-")), board.name);
  }
  const amumuBoards = section.teams.filter(board => board.pieces.some(piece => piece.unitId === "amumu"));
  assert.equal(amumuBoards.length, 3);
  for (const board of amumuBoards) {
    const { current, shared } = guideBody(section, board);
    for (const id of [...exclusiveAdvice, "sample-block-1020-adjustment"]) assert(!shared.has(id));
    assert(current.some(block => block.id.startsWith("kaisa-amumu-") && block.id.endsWith("-roll")));
  }
});

test("owned stars carry into combo imports and an equivalent two-star K/DA card can satisfy the requirement", () => {
  const roster = ["ziggs","neeko","lillia","lucian"].map(id => meta.units.findIndex(unit => unit.id === id));
  const result = comboStarMask(roster, 2, new Set([roster[0],roster[2]]), meta.units);
  assert.deepEqual(result,{mask:5,pending:0});
  assert.deepEqual(comboStarMask(roster,2,new Set([roster[0]]),meta.units),{mask:3,pending:2});
  assert.equal(comboTierCounts(roster,result.mask,meta.units,tiers).activeCount,comboTierCounts(roster,2,meta.units,tiers).activeCount);
});

test("the publishing queue skips historic authoring material and keeps actual update notes", () => {
  const text = { id:"intro", type:"text", text:"2026-11-16：建立 S19 编辑文档。游戏资料仍处于预览阶段，未公布阈值保留 X。" };
  const updates = { id:"changes", title:"更新记录", blocks:[text] };
  assert.equal(isEditorialSection(updates),true);
  assert.equal(isEditorialSection({ ...updates, blocks:[text, { ...text, id:"new", text:"更新四古典烬的配装。" }] }),false);
  assert.equal(isEditorialSection({ ...updates, title:"阵容编辑示例（待填）" }),true);
  assert.equal(isEditorialSection({ ...updates, title:"四古典烬 · 旧棋盘存档" }),true);
  assert.equal(isEditorialSection({ ...updates, title:"四古典烬" }),false);
});

test("推荐开局取同路线摘要，节奏看过渡盘，不把上限盘换人说两遍", () => {
  const eight = { id: "eight", name: "八级", pieces: [], notes: "先来梅尔时走这盘，阿狸和前排两星再存钱上九。" };
  const nine = { id: "nine", name: "九级", pieces: [], notes: "上九后先解锁史密奇。史密奇换妮蔻。" };
  const section = { primaryTeamId: eight.id, summaryBlockId: "intro",
    blocks: [{ type: "text", id: "intro", text: "梅尔来得早、法装多时，八级搜阿狸配梅尔开双法。" }] };
  const phases = [eight, nine].map(team => ({ team, text: "", label: team.name }));
  assert.deepEqual(recommendationGuideAdvice(section, nine, phases), {
    timing: "梅尔来得早、法装多。", upgrade: "八级搜阿狸配梅尔开双法。阿狸和前排两星再存钱上九。",
  });
  assert.deepEqual(recommendationGuideAdvice(section, nine, []), { timing: "", upgrade: undefined });
  assert.equal(recommendationGuideAdvice({ ...section, ownerOpening: "" }, nine, phases).timing, "");
});

test("推荐保留站主文案，优先同路线阶段说明，正文只取对应棋盘的完整操作", () => {
  const team = { id: "main", name: "八级", pieces: [], notes: "薇恩换韦鲁斯。" };
  const stage = { id: "roll", name: "七级", pieces: [], notes: "旧版站位。" };
  const phases = [{ team: stage, text: "", label: stage.name }];
  const section = { primaryTeamId: team.id, ownerOpening: "能合无尽。",
    reroll: { stages: [{ teamId: stage.id, notes: "能合无尽。七级追德莱文和布隆三星。" }] },
    blocks: [{ type: "text", id: "other-note", text: "五级追三星。", boardIds: ["other"] },
      { type: "text", id: "main-note", text: "七八级先稳血，稳住再存钱上九；后面换人。", boardIds: ["main"] }] };
  assert.deepEqual(recommendationGuideAdvice(section, team, phases), {
    timing: "能合无尽。", upgrade: "七级追德莱文和布隆三星。",
  });
  assert.deepEqual(recommendationGuideAdvice(section, team, [], "连胜再玩。"), {
    timing: "连胜再玩。", upgrade: "七八级先稳血，稳住再存钱上九。",
  });
  assert.equal(recommendationGuideAdvice(section, { ...team, ownerNotes: "" }, []).upgrade, undefined);
});

test("board summaries preserve substitution conditions and never cut a sentence in half", () => {
  const note = "七级补蕾欧娜开六护卫。八级蔚开双电子，蔚没来可用两星洛克开双迅击。";
  assert.equal(guideActionSummary(note), note);
  assert.equal(guideActionSummary(note, 16), "七级补蕾欧娜开六护卫。");
  assert.equal(guideActionSummary(""), "");
  assert.equal(guideActionSummary("主C：贾克斯。"), "");
  assert.equal(parseGuideFilters({ rating: "S" }).rating, "S");
  assert.equal(parseGuideFilters({ rating: "T0" }).rating, undefined);
});

test("棋盘副标题只省略独占一段且与当前人口相同的等级", () => {
  assert.equal(boardDetailName("九级 · 爵士狐狸", 9, "爵士狐狸"), "");
  assert.equal(boardDetailName("9人口｜补洛", 9), "补洛");
  assert.equal(boardDetailName("八级 · 双编舞师双法阿狸", 8), "双编舞师双法阿狸");
  for (const name of ["8级追三星", "八人口前不搜", "9级 · 补洛", "9级上限 · 七海之歌岩雀"]) {
    assert.equal(boardDetailName(name, 8), name);
  }
});

test("对比阵容按实际棋盘取交集，区分留场英雄调位和换装，跨人口不误报下场", () => {
  const snapshot = json("../data/public-preview.json");
  const boards = comparisonBoards(snapshot.sections, data.id);
  const current = boards.find(b => b.guide === "frontman-ashe" && b.level === 6);
  const units = new Map(data.units.map(unit => [unit.id, unit]));
  const candidates = comparisonChoices(boards, units, "主宰寒冰", { source: current });
  assert.equal(candidates.length, 1);
  const target = candidates[0].board;
  assert.equal(target.href, "/guides/ocean-ashe-lulu?team=lv6");
  const changes = compareRosters(current, target);
  assert.equal(candidates[0].shared, 2);
  assert.deepEqual(changes.kept.filter(change => change.gear).map(change => change.from.unitId), ["ashe"]);
  assert.deepEqual(changes.kept.filter(change => change.moved).map(change => change.from.unitId), ["taric"]);
  assert.equal(changes.removed.length, 4);
  assert.equal(changes.added.length, 4);

  // Equipment transferred to another unit still counts. Track duplicate copies individually.
  const loadout = (...items) => ({ pieces: items.map((gear, i) => ({ ...current.pieces[i], items: gear })) });
  const swap = compareRosters(loadout(["bow", "bow"], ["tear"]), loadout(["tear"], ["bow", "rod"]));
  assert.deepEqual(swap.fewer, ["bow"]);
  assert.deepEqual(swap.more, ["rod"]);

  const nine = boards.find(b => b.guide === current.guide && b.level === 9);
  const promotion = compareRosters(current, nine);
  assert.equal(promotion.removed.length, 0);
  assert.deepEqual(promotion.added.map(p => p.unitId).sort(), ["bard", "galio", "nunu-willump"]);
});

test("同人口筛选和双棋盘搜索先命中实际变阵，旧选盘不覆盖新结果", () => {
  const boards = comparisonBoards(json("../data/public-preview.json").sections, data.id);
  const units = new Map(data.units.map(unit => [unit.id, unit]));
  const choices = (query, options) => comparisonChoices(boards, units, query, options).map(row => row.board);
  assert.equal(choices("三爵士乐巴德", { level: 8 })[0].href, "/guides/jazz-bard?team=lv8");

  const jinx = choices("爵士金克丝", { level: 8 })[0];
  const selected = { selectedId: jinx.id };
  const match = choices("金克丝 芮尔", selected).find(board => board.guide === jinx.guide);
  assert.ok(match.pieces.some(piece => piece.unitId === "rell"));
  assert.notEqual(match.id, jinx.id);
  assert.ok(choices("金克丝＋芮尔").some(board => board.id === match.id));
  for (const [query, id] of [["洛", "rakan"], ["洛克", "locke"], ["烬", "jhin"], ["安妮", "annie"]]) {
    const results = choices(query);
    assert.ok(results.length);
    assert.ok(results.every(board => board.pieces.some(piece => piece.unitId === id)), query);
  }
  assert.equal(choices("爵士金克丝", { selectedId: match.id })[0].id, match.id);
});
