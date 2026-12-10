// 加载网站源码与仓库快照，供 notes 命令行复用网站自身的计算口径。
// 只读：清空数据库连接，网站逻辑因此只读取仓库里的公开快照与 data/*.json。
import { readFileSync } from "node:fs";
import { installSiteLoader, siteRoot, stubSiteModule } from "./site-loader.mjs";

export const siteOrigin = "https://tftnotes.com";

// 首页推荐卡片由 GuideList 选出后交给 PatchRecommendationList 渲染；这里只截取它的入参。
stubSiteModule("components/PatchRecommendationList.tsx", `
export function PatchRecommendationList(props) { (globalThis.__notesHomeCaptures ??= []).push(props); return null; }
`);

let loading;

export function readSiteJson(path) {
  return JSON.parse(readFileSync(new URL(path, siteRoot), "utf8"));
}

/** 一次性加载网站模块和公开快照。重复调用返回同一份结果。 */
export function loadSite() {
  loading ??= load();
  return loading;
}

async function load() {
  delete process.env.DATABASE_URL;
  delete process.env.DATABASE_AUTH_TOKEN;
  installSiteLoader();
  const imports = {
    data: "data/index.ts",
    publication: "server/publication.ts",
    siteSearch: "server/site-search.ts",
    patchRecommendations: "server/patch-recommendations.ts",
    recommendationLabels: "domain/patch-recommendations.ts",
    documentFlow: "domain/document-flow.ts",
    reading: "domain/guide-reading.ts",
    slugs: "domain/guide-slugs.ts",
    redirects: "domain/legacy-guide-redirects.ts",
    team: "domain/team.ts",
    familyStats: "domain/guide-family-stats.ts",
    variantStrip: "domain/guide-variant-strip.ts",
    mainSuggestions: "domain/guide-main-suggestions.ts",
    placement: "domain/guide-placement.ts",
    carryStats: "domain/guide-carry-stats.ts",
    homeSearch: "domain/home-guide-search.ts",
    homePreview: "domain/home-guide-preview.ts",
    heroAugments: "domain/hero-augments.ts",
    versionUpdates: "domain/version-updates.ts",
    rerollStages: "domain/reroll-stages.ts",
    rosterImport: "domain/roster-import.ts",
    families: "domain/guide-families.ts",
    publishedLayout: "domain/published-board-layout.ts",
    unitSearch: "domain/unit-search.mjs",
    traitNames: "domain/trait-names.mjs",
    guideSearch: "domain/guide-search.ts",
    gearLibrary: "domain/gear-library.ts",
    heroInsights: "domain/hero-insights.ts",
    traitPerformance: "domain/trait-performance.ts",
    itemSearch: "domain/item-search.ts",
    augmentLibrary: "domain/augment-library.ts",
    gameCount: "lib/game-count.ts",
    beijingTime: "lib/beijing-time.ts",
    guidePlacement: "components/GuidePlacement.tsx",
    publicPayload: "server/public-page-payload.ts",
  };
  const entries = await Promise.all(Object.entries(imports).map(async ([name, path]) =>
    [name, await import(new URL(path, siteRoot).href)]));
  const mod = Object.fromEntries(entries);
  const live = await mod.publication.publicGuidePublication();
  if (!live) throw new Error("仓库里没有可读的公开快照（site/data/public-preview.json）");
  const json = name => readSiteJson("data/" + name + ".json");
  const data = {
    currentPatch: json("current-patch"),
    familyStats: json("guide-family-stats"),
    familyMap: json("guide-family-map"),
    placement: json("guide-placement"),
    carryStats: json("guide-carry-stats"),
    recommendationStats: json("patch-recommendation-stats"),
    heroStats: json("hero-stats"),
    traitStats: json("trait-stats"),
    traitReference: json("trait-reference"),
    augmentCatalog: json("augment-catalog"),
    augmentResults: json("augment-results"),
    heroAugments: json("hero-augments"),
    itemWearers: json("item-wearers"),
    itemReference: json("item-reference"),
    emblemEquipment: json("emblem-equipment"),
  };
  return { mod, live, data, season: mod.data.season };
}

/** 网站首页「本版推荐」实际选出的卡片：用 react-dom/server 渲染 GuideList 并截取推荐列表入参。 */
export async function captureHomeRecommendations(site, checkedAt = Date.now()) {
  const { mod, live, data } = site;
  const [{ createElement }, { renderToStaticMarkup }, { GuideList }] = await Promise.all([
    import("react"), import("react-dom/server"), import(new URL("components/GuideList.tsx", siteRoot).href),
  ]);
  const { readableSection, sectionTeams } = mod.documentFlow;
  const { heroAugmentCategory } = mod.heroAugments;
  const { isVersionUpdate, sameEdition } = mod.versionUpdates;
  const current = site.season;
  // 与 app/page.tsx 组装首页索引的方式一致。
  const sections = live.sections.filter(section => readableSection(section) && !mod.reading.isEditorialSection(section) && !isVersionUpdate(section));
  const guides = sections.filter(section => section.kind === "guide" || sectionTeams(section).length || section.title !== section.category);
  const homeSeason = sameEdition(live.season.id, current.id) ? current : live.season;
  const { currentPatchRecommendations, homepageCardCopies } = mod.patchRecommendations;
  const index = mod.publicPayload.packPublicPagePayload({
    sections: guides.filter(section => section.category !== heroAugmentCategory).map(section => mod.homePreview.homeGuidePreview(section, homeSeason)),
    heroSections: guides.filter(section => section.category === heroAugmentCategory).map(section => mod.homePreview.homeGuidePreview(section, homeSeason)),
    recommendations: currentPatchRecommendations(live),
    baseRecommendations: live.ownerHome?.recommendations ? currentPatchRecommendations({ ...live, ownerHome: undefined }) : undefined,
    cardCopies: homepageCardCopies(live),
    ownerHome: live.ownerHome,
    retainedHomeSelections: live.retainedHomeSelections,
  });
  const patch = sameEdition(live.season.id, data.currentPatch.seasonId) ? data.currentPatch : undefined;
  globalThis.__notesHomeCaptures = [];
  renderToStaticMarkup(createElement(GuideList, {
    index, season: homeSeason === current ? undefined : homeSeason, initial: {}, patch, trendsAvailable: true, checkedAt,
  }));
  const [captured] = globalThis.__notesHomeCaptures;
  globalThis.__notesHomeCaptures = [];
  return captured ?? { cards: [] };
}

export async function repositoryCompOverview({ mod, live, data, season }) {
  const { buildCompOverview } = await import(new URL("domain/comp-overview.ts", siteRoot).href);
  const { readableSection, sectionTeams } = mod.documentFlow;
  const { isVersionUpdate, sameEdition } = mod.versionUpdates;
  const guides = live.sections.filter(section => readableSection(section) && !mod.reading.isEditorialSection(section) &&
    !isVersionUpdate(section) && (section.kind === "guide" || sectionTeams(section).length || section.title !== section.category));
  const patch = sameEdition(live.season.id, data.currentPatch.seasonId) ? data.currentPatch : undefined;
  const recommendations = mod.patchRecommendations.currentPatchRecommendations(live);
  return buildCompOverview(data.familyStats, patch, sameEdition(live.season.id, season.id) ? season : live.season,
    guides, recommendations, () => false, (section, teams) =>
      mod.guidePlacement.guideDirectoryCorePlacements(section, teams, data.familyStats, recommendations?.reviewedRollingPatch,
        { systemOnly: true }), undefined, mod.guidePlacement.guideUnrankedSample);
}
