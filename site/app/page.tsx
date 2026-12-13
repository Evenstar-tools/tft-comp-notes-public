import { Suspense } from "react";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { publicGuidePublication } from "@/server/publication";
import { packedHomeGuideIndex } from "@/server/home-guide-index";
import homeGuideTemplate from "@/.home-guides/template.json";
import type { HomeGuideTemplate } from "@/lib/home-guide-index";
import type { Publication, Section } from "@/domain/document";
import { season as currentSeason } from "@/data";
import { readableSection, sectionTeams } from "@/domain/document-flow";
import { homeGuidePreview, type GuideRecordingDates } from "@/domain/home-guide-preview";
import recordedGuideDates from "@/data/guide-recorded-at.json";
import { guideLink, isEditorialSection, parseGuideFilters, type GuideFilters } from "@/domain/guide-reading";
import { guideNavigationHref } from "@/domain/guide-navigation";
import { guideWearerQuery, splitGuideConditions } from "@/domain/guide-search";
import { validItemLibraryReturn } from "@/domain/links";
import { heroAugmentCategory } from "@/domain/hero-augments";
import { editionScope, isLiveLaunchTransition, isOfficialEdition, isVersionUpdate, sameEdition } from "@/domain/version-updates";
import { currentPatchRecommendations, homepageCardCopies } from "@/server/patch-recommendations";
import currentPatch from "@/data/current-patch.json";
import compTrendHistory from "@/data/comp-trends.json";
import { buildCompTrendModel } from "@/domain/comp-trends";
import guideFamilyStats from "@/data/guide-family-stats.json";
import { buildCompOverview, overviewStyles, type CompOverview } from "@/domain/comp-overview";
import { placeOverviewComps, placedTierByBoard } from "@/domain/tier-placements";
import { compTrendPanelPaused, homeTab, homeTabs, isHomeOverview } from "@/domain/home-view";
import { currentArtifactRanking } from "@/server/artifact-trend";
import { SiteFooter } from "@/components/SiteFooter";
import { PublishedGuideList } from "@/components/PublishedGuideList";
import { guideDirectoryCorePlacements, guideFeaturesForSystem, guideUnrankedSample } from "@/components/GuidePlacement";
import { OwnerGate } from "@/components/OwnerGate";
import { HomeGuidePosition } from "@/components/HomeGuidePosition";
import { HomeGuideBanner } from "@/components/GuideNavigation";
import { performSiteSearch } from "@/server/site-search";
import "./home-recommendations.css";
import "@/components/comp-overview.css";

export const dynamic = "force-dynamic";
const guideDates: Record<string, GuideRecordingDates> = recordedGuideDates;
const homeOverviews = new WeakMap<Publication, CompOverview>();

// The page applies owner placements itself; only the board tags it shows elsewhere need the published result.
function publicOverview({ boardsById: _boards, ...overview }: CompOverview, tierByBoard?: CompOverview["tierByBoard"]): CompOverview {
  return { ...overview, tierByBoard: tierByBoard ?? overview.tierByBoard };
}

type HomeQuery = Record<string, string | string[] | undefined>;

function HomeFirstView({ filters, fromItem, retry }: { filters: GuideFilters; fromItem?: string; retry?: string }) {
  const active = homeTab(filters);
  return <div className="home-library">
    <div className="home-guide-library">
      <HomeGuideBanner patch={currentPatch} />
      <div className="home-browse-controls">
        <div className="guide-order-row">
          <nav className="guide-library-tabs home-patch-tabs" aria-label="阵容分栏">
            {homeTabs.map(tab => <a key={tab.id} aria-current={tab.id === active ? "page" : undefined}
              href={guideNavigationHref("/", tab.filters, fromItem)} aria-label={tab.label}>
              {tab.label}
            </a>)}
          </nav>
        </div>
        <a href={guideNavigationHref("/find", filters.q ? { q: filters.q } : {})} className="home-first-search">搜索阵容、棋子</a>
      </div>
      <div className="home-first-results">
        {retry ? <p role="alert">阵容暂时无法加载。<a href={retry}>重试</a></p> : <>
          <p role="status">正在加载{homeTabs.find(tab => tab.id === active)?.label}…</p>
          <div className="home-patch-cards" aria-hidden="true">
            {[0, 1, 2].map(index => <div key={index} className="home-patch-card home-first-card">
              <span /><span /><span />
            </div>)}
          </div>
        </>}
      </div>
    </div>
  </div>;
}

function homeTrends(live: Publication, guides: Section[], patch?: typeof currentPatch & { launchTransition?: boolean }) {
  if (!editionScope(live.season.id)) return;
  const boards = new Map(guides.map(section => [
    section.id, new Set(sectionTeams(section).filter(team => !team.guideOnly).map(team => team.id)),
  ]));
  const sections = new Map(guides.map(section => [section.id, section]));
  const model = buildCompTrendModel(compTrendHistory, live.season, boards, patch, (sectionId, teamId) => {
    const section = sections.get(sectionId);
    if (!section) return;
    const teams = sectionTeams(section).filter(team => !team.guideOnly);
    const primary = teams.find(team => team.id === section.primaryTeamId) ?? teams[0];
    const team = teamId ? teams.find(team => team.id === teamId) : primary;
    if (team && primary) return overviewStyles(section, team, primary, section.gameData ?? live.season).playstyle;
  });
  if (isLiveLaunchTransition(patch)) return model && model.days.length >= 2 ? model : undefined;
  return model ?? {
    scope: isOfficialEdition(live.season.id) ? "国际服排位 · 数据待更新" : "PBE · 数据待更新",
    days: [], tracks: [], patches: [], discoveries: [],
  };
}

export default async function Home({ searchParams }: { searchParams: Promise<HomeQuery> }) {
  const publication = publicGuidePublication().then(live => ({ live, failed: false }), error => {
    console.error("阵容首页读取失败", error instanceof Error ? error.message : "unknown");
    return { live: null, failed: true };
  });
  const query = await searchParams;
  const filters = parseGuideFilters(query);
  const fromItem = validItemLibraryReturn(query.fromItem);
  const content = <Suspense fallback={<HomeFirstView filters={filters} fromItem={fromItem} />}>
    <HomeContent publication={publication} query={query} filters={filters} fromItem={fromItem} />
  </Suspense>;
  return <>
    {query.ownerEdit === "1" ? <OwnerGate resumeTitle="编辑本版推荐" readerHref="/">{content}</OwnerGate> : content}
    <SiteFooter />
  </>;
}

async function HomeContent({ publication, query, filters, fromItem }: {
  publication: Promise<{ live: Publication | null; failed: boolean }>;
  query: HomeQuery; filters: GuideFilters; fromItem?: string;
}) {
  const { live, failed } = await publication;
  if (failed) {
    const retry = new URLSearchParams();
    for (const [name, value] of Object.entries(query)) {
      if (typeof value === "string") retry.set(name, value);
      else value?.forEach(entry => retry.append(name, entry));
    }
    return <HomeFirstView filters={filters} fromItem={fromItem} retry={retry.size ? "/?" + retry : "/"} />;
  }
  const showingOverview = isHomeOverview(filters.view);
  const term = showingOverview ? undefined : splitGuideConditions(filters.q ?? "")[0];
  const initialSearch = term && !filters.scope && !guideWearerQuery(term)
    ? await performSiteSearch(term, filters.exclude, live).catch(() => undefined) : undefined;
  const sections = live?.sections.filter(section => readableSection(section) && !isEditorialSection(section) && !isVersionUpdate(section)) ?? [];
  const guides = sections.filter(section => section.kind === "guide" || sectionTeams(section).length || section.title !== section.category);
  const heroGuides = guides.filter(section => section.category === heroAugmentCategory);
  const showingHeroAugments = filters.view === "hero-augments";
  const showingTrends = filters.view === "comp-trends";
  const showingTiers = filters.view === "tier-wall";
  const regularGuides = guides.filter(section => section.category !== heroAugmentCategory);
  const notes = sections.filter(section => !guides.includes(section));
  const patch = live && sameEdition(live.season.id, currentPatch.seasonId) ? currentPatch : undefined;
  const homeSeason = live && sameEdition(live.season.id, currentSeason.id) ? currentSeason : live?.season;
  const trends = live && showingTrends && !compTrendPanelPaused ? homeTrends(live, regularGuides, patch) : undefined;
  const recommendations = currentPatchRecommendations(live);
  let overview = live && homeOverviews.get(live);
  if (live && homeSeason && !overview) {
    overview = buildCompOverview(guideFamilyStats, patch, homeSeason, guides, recommendations,
      path => existsSync(join(process.cwd(), "public", path.slice(1))),
      (section, teams) => guideDirectoryCorePlacements(section, teams, guideFamilyStats, recommendations?.reviewedRollingPatch,
        { systemOnly: true }), guideFeaturesForSystem, guideUnrankedSample);
    homeOverviews.set(live, overview);
  }
  const placements = live?.ownerHome?.tierPlacements;
  const placed = overview ? placeOverviewComps(overview.comps, overview.unranked, placements) : undefined;
  const placedTiers = overview && placed ? placedTierByBoard(overview.tierByBoard, placed, overview.boardsById, placements) : undefined;
  return (
    <div className="home-library">
      {live && homeSeason && guides.length ? (
        <>
          <PublishedGuideList index={packedHomeGuideIndex(live, () => ({
              sections: regularGuides.map(section => homeGuidePreview(section, homeSeason, guideDates[section.id])),
              heroSections: heroGuides.map(section => homeGuidePreview(section, homeSeason, guideDates[section.id])),
              recommendations,
              baseRecommendations: live.ownerHome?.recommendations ? currentPatchRecommendations({ ...live, ownerHome: undefined }) : undefined,
              cardCopies: homepageCardCopies(live),
              ownerHome: live.ownerHome,
              retainedHomeSelections: live.retainedHomeSelections,
              ...(showingTiers ? { overview: overview ? publicOverview(overview, placedTiers) : undefined } : {
                overviewTiers: placedTiers,
                overviewFeatures: overview?.featuresByBoard,
              }),
              // Families keep their features when the owner takes them off the wall; only the tier label follows the placement.
              overviewFamilies: overview && placed ? Object.fromEntries(overview.comps.filter(comp => comp.appearances !== null)
                .map(({ id, features }) => [id, { tier: placed.comps.find(comp => comp.id === id)?.tier ?? "unranked", features }])) : undefined,
              ...(showingTrends && { trends, artifactRanking: currentArtifactRanking(live.season.id) }),
            }), homeGuideTemplate as HomeGuideTemplate, showingTrends ? "trends" : showingTiers ? "tier-wall" : "library")}
            season={homeSeason === currentSeason ? undefined : homeSeason} initial={filters} initialSearch={initialSearch}
            patch={patch} fromItem={fromItem} checkedAt={Date.now()} />
          <HomeGuidePosition />
        </>
      ) : <>
        <HomeGuideBanner patch={patch} />
        {showingHeroAugments && <a className="text-link" href={guideNavigationHref("/", { ...filters, view: undefined, sort: "category" }, fromItem)}>常规阵容</a>}
        <section className="empty-state">
          <h2>{showingHeroAugments ? "暂无已发布英雄强化阵容" : "暂无已发布阵容"}</h2>
          <a className="text-link" href="/heroes">查看英雄图鉴</a>
        </section>
      </>}
      {!showingHeroAugments && !!notes.length && <nav className="flow-actions home-notes" aria-label="补充资料">
        {notes.map(note => <a key={note.id} href={guideLink(note.id)}>{note.title}</a>)}
      </nav>}
    </div>
  );
}
