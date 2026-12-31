"use client";

import { validItemLibraryReturn } from "@/domain/links";
import { Fragment, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type MouseEvent } from "react";
import { Backpack, ChevronRight, Search, X } from "lucide-react";
import dynamic from "next/dynamic";
import { guideRerollTargets } from "@/domain/reroll-targets";
import { season as currentSeason } from "@/data";
import familyData from "@/data/guide-family-stats.json";
import coreData from "@/data/patch-recommendation-stats.json";
import { displayGuideName, displayTraitNames } from "@/domain/trait-names.mjs";
import { filterRecommendationTier, canRankRecommendations, compareGuideFamilyPerformance, currentRecommendationEvidence, familyBoardIds, familyMetricValue, formatRecommendationMean, hasHomeRecommendationSample, homeRecommendationEligible, guideDirectoryTier, recommendationGroupAllowsGuide, guideFamilyBoardIds, guideFamilyRows, guideTierLabels as tierLabels, previousRecommendationDeadline, recommendationGroup, recommendationTier, selectDataRecommendations, selectRecommendationRoutes, type RecommendationMode, type GuideFamilyDirection, type GuideFamilyMetric, type GuideFamilySnapshot, type GuideFamilyStat, type HomeRecommendationRating, type RecommendationGroup, type RecommendationStats } from "@/domain/guide-family-stats";
import { isApprovedSystemSample, placementEvidenceKind } from "@/domain/guide-placement";
import { guideStatsPortraitIds } from "@/domain/guide-stats-portraits";
import { carryMinGames, guideCarryRows } from "@/domain/guide-carry-stats";
import { sectionTeams } from "@/domain/document-flow";
import { boardTitle, groupGuides, type GuideFamily } from "@/domain/guide-families";
import { boardLevel, guideActionSummary, guideBoardKind, guideBoardName, guideFacets, guideLink, guidePlaystyle, guideRollLevel, guideRoster, guideRoute, guideStrategyLabel, guideTitleWithoutPlaystyle, matchingGear, parseGuideFilters, primaryFirst, readingNotes, recommendationGuideAdvice, repeatsFormationLabel, sourceSummary, type GuideFilters, type GuideSearchScope, type GuideSort } from "@/domain/guide-reading";
import { authoredDirectoryRoute, authoredDirectoryRoutes, isArchivedRerollBoard, rerollEntryTeamId } from "@/domain/reroll-stages";
import { activeHomeRecommendationOverrides, patchRecommendationLabels, recommendationCardCopy, type PatchRecommendation, type PatchRecommendationBatch } from "@/domain/patch-recommendations";
import { unitSearchNames } from "@/domain/unit-search.mjs";
import { boardSearchQuery } from "@/domain/board-search-query";
import { makeItemSearchTerms } from "@/domain/item-search";
import { guideCondition, homeGuideFilter, matchesGuideStyle, openingCondition, searchModeSwitch, searchPhaseNote, splitGuideConditions, guideSearchKey, guideStyleKey } from "@/domain/guide-search";
import { equippedGuideRoutes, familyNameMatches, homeSearchIntent, matchHomeGuide, searchUnitIds } from "@/domain/home-guide-search";
import { itemAliases } from "@/domain/roster-import";
import type { Section } from "@/domain/document";
import type { Season, Team } from "@/domain/types";
import { heroAugmentCategory, heroAugmentForGuide } from "@/domain/hero-augments";
import { beijingDateTime } from "@/lib/beijing-time";
import { homeGuideReturn } from "@/lib/home-position";
import { guideNavigationChange, guideNavigationHref } from "@/domain/guide-navigation";
import { directoryCards, standaloneDirectoryGuide, type DirectoryCard } from "@/domain/guide-directory";
import { guideBoardSearchAliases } from "@/domain/guide-slugs";
import { formatGameCount } from "@/lib/game-count";
import { HomeGuideBanner } from "./GuideNavigation";
import { SiteSearchResults, useSiteSearch } from "./SiteSearchResults";
import { searchQueryLimit, siteSearchIntent, type SiteSearchResponse } from "@/domain/site-search";
import { isLiveLaunchTransition, sameEdition } from "@/domain/version-updates";
import { guideCorePlacement, guideDirectoryCorePlacements, guideSettlementLevels, type GuideCorePlacement } from "./GuidePlacement";
import { formationCoreResult } from "./GuideFormationStats";
import { PatchRecommendationList, type RecommendationCard } from "./PatchRecommendationList";
import { useOwnerSession } from "./OwnerSession";
import { OwnerEditBar, OwnerEditFlag, OwnerInlineEdit, OwnerPageDrawer, useOwnerPageEditor, type TierMove } from "./OwnerPageEditor";
import { OwnerCardCopy } from "./OwnerCardCopy";
import { applyOwnerHomeRecommendations, homeContentBlocks, setHomeRecommendationTier, type HomeFields } from "@/domain/owner-content";
import { reorderRecommendation, type ProjectPlacements, type RecommendationChoice, type RecommendationSlot } from "./RecommendationPlacement";
import { GuideConditionIcon } from "./GuideEquipmentConditions";
import { guideConditionName, guideConditionsAnchor, guideEquipmentConditions } from "@/domain/guide-equipment-conditions";
import { HomeGearSearch, isHomeGear } from "./HomeGearSearch";
import { planFromSearch } from "@/domain/gear-planner";
import { ArchiveLayoutSwitch, CompactGuideRow, CompactHeader } from "./CompactGuideRow";
import { archiveParams, archiveView, sortedArchive, type ArchiveView } from "@/domain/archive-layout";
import { GuideStatsTable, guideStatsMetricLabels, type GuideStatsTableRow } from "./GuideStatsTable";
import { homeCohortLabel } from "@/domain/rank-scope.mjs";
import { GUIDE_SECTION_IDS } from "@/domain/guide-identities";
import { rekeyMovedBoardEdits } from "@/domain/published-board-layout";
import { ArtifactTrendRanking } from "./ArtifactTrendRanking";
import { createdSections, releasedSection, useGuideReleases } from "@/hooks/use-guide-releases";
import { decodeHomeGuideIndex, type HomeGuideTemplate } from "@/lib/home-guide-index";
import { extractPublicGuideIdFromHref } from "@/domain/analytics";
import { rememberGuideEntry, trackSearchResultOpen, trackSearchResults } from "@/lib/analytics";
import { compTrendPanelPaused, homeTab, homeTabs, isHomeOverview, type HomeOverviewView } from "@/domain/home-view";
import { compTiers, overviewMeanLabel } from "@/domain/comp-overview";
import { moveOverviewComp, overviewPlacement, overviewPlacementKeys, placeOverviewComps, resetOverviewPlacement,
  tierPlacementGroups, type TierPlacementGroup } from "@/domain/tier-placements";
import { CompTierWall } from "./CompTierWall";
import { GuideFeatureBadges } from "./GuideFeatureBadges";
import { TrendBadge } from "./TrendBadge";
import { latestGuideActivity } from "@/domain/guide-recency";
import { guideArchivePlacements, systemMeanTone, type GuideArchivePlacement } from "@/domain/guide-variant-strip";

const GearPlanner = dynamic(() => import("./GearPlanner"), {
  // A direct link must not show an interactive inventory before it can accept clicks.
  ssr: false,
  loading: () => <p role="status" className="site-lookup-message">正在加载装备选阵…</p>,
});
const trendLoading = () => <p className="site-lookup-message" role="status">正在加载阵容趋势…</p>;
const DirectTrends = dynamic(() => import("./HomeTrends"), { loading: trendLoading });
function warmTrends() {
  if (!compTrendPanelPaused) void import("./HomeTrends").catch(() => {});
}

// Start the independent chart chunk while the published homepage hydrates.
// Keep direct visits server-rendered and avoid suspending the whole tab on an in-page switch.
if (typeof window !== "undefined") {
  const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (!network?.saveData && !network?.effectiveType?.includes("2g")) warmTrends();
}

function InlineTrends(props: ComponentProps<typeof DirectTrends>) {
  const [Panel, setPanel] = useState<typeof DirectTrends>();
  useEffect(() => {
    void import("./HomeTrends").then(module => setPanel(() => module.default), () => setPanel(() => DirectTrends));
  }, []);
  return Panel ? <Panel {...props} /> : trendLoading();
}

const GuideCardBoard = dynamic(() => import("./GuideCardBoard").then(module => module.GuideCardBoard));

const backupCategory = "次选";
const tierOrder: string[] = [tierLabels.recommended, tierLabels.secondary, tierLabels.review];
type View = "regular" | "hero-augments" | HomeOverviewView;
type Selections = { category: string; style: string; cost: number };
type Choices = Partial<Record<View, Selections>>;
type FamilySort = { metric: GuideFamilyMetric; direction: GuideFamilyDirection };
const emptyFilters = { category: "", style: "", cost: 0 };
const latestDefaultLimit = 10;
const latestExpandedLimit = 20;
const guideResultSelector = "a.guide-result-main, a.guide-companion-link, a.guide-stats-link, a.compact-guide-link";
const searchResultSelector = guideResultSelector + ", a[data-search-result], a[data-home-search-result], a.home-patch-card-link";
const recommendationSecondaryCarries = new Map<string, { unitId: string; boardId: string }>([
  [GUIDE_SECTION_IDS.oceanGraves, { unitId: "taliyah", boardId: "00000000-0000-4000-8000-000000000076" }],
  [GUIDE_SECTION_IDS.kdaNeeko, { unitId: "akali-kda", boardId: "00000000-0000-4000-8000-000000000039" }],
  [GUIDE_SECTION_IDS.rockVayne, { unitId: "pyke", boardId: "00000000-0000-4000-8000-000000000068" }],
]);

function filterView(view: GuideFilters["view"]): View {
  return view === "hero-augments" || isHomeOverview(view) ? view : "regular";
}

function familySortFrom(filters: GuideFilters): FamilySort {
  const metric = filters.metric ?? "mean";
  return { metric, direction: filters.direction ?? (metric === "mean" ? "asc" : "desc") };
}

function recommendationMode(filters: GuideFilters): RecommendationMode {
  // Old ?rec=manual and rating-only links now open the combined first tab.
  return filters.rec ?? "auto";
}

function defaultSort(view: View, filters: GuideFilters): GuideSort {
  return filters.sort ?? (view === "regular" && filters.category ? "category" : "recommended");
}

// Compact forms of the current authored intros. Future source edits take precedence.
const shortOpenings: Record<string, readonly [source: string, short: string]> = {
  "四国风霞": ["霞来得早、场面能赢就走四国风。八级用四心之钢打工，先让霞上场做任务。", "霞来得早、场面能赢，八级用四心之钢打工。"],
  "高能流行芬妮&炸弹": ["六级上四高能、芬妮、斯维因，二费来得多再一起追三。", "六级追芬妮、璐璐和小炮。四个三星开巨星。"],
  "五天才玛尔扎哈": ["玛尔扎哈、艾克来得多就停七一起追三。五天才七级成型。", "玛尔扎哈、艾克来得多，七级一起追三。"],
  "四主宰艾克辛德拉": ["辛德拉、艾克来得早走七级慢搜；双三成型立刻升八／九，别死停七级。", "辛德拉、艾克来得早走七级慢搜；双三立刻升八／九，别死停七级。"],
  "爵士金克丝": ["八级自带 9 个非唯一羁绊，拉九零换牌自动领史密奇；物理装主养金克丝，战士装留史密奇。", "八级双两星稳血，原盘上九解锁史密奇。"],
  "四大触打击乐德莱文": ["德莱文、布隆来得早，有青龙刀或无尽就走。前期两星韦鲁斯带输出装，两星俄洛伊带肉装。德莱文、布隆各自两星再接装，预留一张韦鲁斯和俄洛伊补羁绊。七级优先追德莱文和布隆，卡莎顺手留。", "德莱文、布隆来得早，有青龙刀或无尽就七级一起追三。"],
  "五杀天使": ["炸弹人带羊刀，纳尔带肉。七级上纳尔、奥拉夫、死歌、炸弹人开天使，八级天使、约里克两星接装。不同名五杀合计 9 星开铁男，没开先用乌鸦，开了换铁男，九级补回乌鸦。", "七级开天使，八级找天使和约里克两星。"],
  "双电子泽丽": ["速九跳九。高血高经济时，八级用现成打工盘过渡，直上九搜泽丽和蒙多。青龙刀、无尽先给芸阿娜，两星凯尔或卢锡安接装。优先两星泽丽；女枪先两星就上她和卢锡安。蒙多两星再接蕾欧娜的肉装。", "保血存钱，直接上九找泽丽和蒙多。"],
  "七海之歌扎克男枪": ["奥拉夫带男枪装，鳄鱼带两件肉装开艾希。七级上五个不同的海之歌或主唱开扎克，塔里克只算一个。八级搜男枪、扎克，谁两星谁接装，留一张空装鳄鱼。", "七级凑五个不同的海之歌或主唱开扎克，八级找扎克、男枪两星。"],
  "K/DA转芬妮": ["有 K/DA 纹章再走。二阶段选秀前刷 4 次解锁芬妮。金铲铲加大棒可合纹章。", "有 K/DA 转再走，二阶段选秀前刷 4 次开芬妮。"],
  "K/DA毒舞莉莉娅": ["2-1 拿到莉莉娅专属，先合离子或正义。五级先拼双护卫、五颗 K/DA 星。", "五级追莉莉娅，先合离子或正义。"],
  "救生员鳄鱼": ["2-1 拿到雷克顿专属，有大剑、反曲弓或锁子甲再走。雷克顿先穿两件装备开艾希，未解锁前用佐伊凑三海之歌。", "鳄鱼先穿两件开艾希，六级追三。"],
  "骑熊安妮": ["2-1 拿到安妮专属才走。先做纳什或法爆，看到提伯斯就买。强化已解锁提伯斯，低星熊没成型时让内瑟斯扛。", "先合纳什或法爆，六级追安妮三星。"],
  "咬痕伊莉丝": ["2-1 拿齿痕。伊莉丝张数多、大棒能合装时走。五级同追伊莉丝和瑟提，尽早开 3 离子火花积攒格温的欢呼。", "伊莉丝多、大棒能合装时，五级同追伊莉丝和瑟提。"],
};

function displayOpening(text: string) {
  return displayTraitNames(text).replaceAll("海洋", "海之歌").replace(/拿\s*Bite Marks/g, "拿齿痕");
}

function homeOpening(text: string, title: string, augment?: ReturnType<typeof heroAugmentForGuide>) {
  if (augment) {
    text = text.replace(new RegExp("^" + augment.round + "\\s*(?:拿到?|选到?)\\s*[^。！；，,]+[。！，,；][\\s，,]*"), "");
  }
  const firstLine = text.trim();
  const prefix = firstLine.match(/^([一二三四五六七八九十\d]+级)\s*·\s*/)?.[0] ?? "";
  for (const separator of ["：", ":"]) {
    const heading = prefix + title + separator;
    if (firstLine.startsWith(heading)) {
      text = (prefix ? prefix.split("·")[0].trim() + "：" : "") + firstLine.slice(heading.length).trimStart();
      break;
    }
  }
  return (text.match(/^[^。！；\n]+[。！；]?/)?.[0].trim() ?? "").replace(/；$/, "。");
}

export type HomeWorkspace = Pick<ReturnType<typeof useOwnerPageEditor<HomeFields>>,
  "editing" | "busy" | "unsaved" | "conflict" | "working" | "published" | "change" | "open"> & {
  active?: {kind: string; entry?: string; featured?: boolean};
  addFeatured: () => void;
  releases: ReturnType<typeof useGuideReleases>;
  family: GuideFamilySnapshot & {previous?: GuideFamilySnapshot};
  core: RecommendationStats;
  persist: () => Promise<void>;
  renderPanel: (props: {choices:RecommendationChoice[];project:ProjectPlacements;tierConditionName?:string;tierMove?:TierMove}) => React.ReactNode;
  bannerAction: React.ReactNode;
};

export function GuideList({ workspace, index, template, season = currentSeason, initial = {}, initialSearch, patch, fromItem: initialItem, checkedAt }: {
  workspace?: HomeWorkspace;
  index: string; template?: HomeGuideTemplate; season?: Season; initial?: GuideFilters;
  initialSearch?: SiteSearchResponse;
  patch?: { seasonId: string; build: string; label: string; updateId: string; effectiveAt: string; launchTransition?: boolean;
    metaTftPatch: { patch: string; bPatch?: string }; tierFilter?: string | string[]; patchWindowDays?: number };
  fromItem?: string;
  checkedAt: number;
}) {
  const liveFeed = useGuideReleases(!workspace);
  const releases = workspace?.releases ?? liveFeed;
  const homeFamilyStats: GuideFamilySnapshot & { previous?: GuideFamilySnapshot } = workspace?.family ?? familyData;
  const familyStats = homeFamilyStats;
  const coreStats: RecommendationStats = workspace?.core ?? coreData;
  const { sections, heroSections, artifactRanking, recommendations: publishedRecommendations, baseRecommendations,
    cardCopies, ownerHome, retainedHomeSelections, overview, overviewFamilies,
  } = useMemo(() => {
    const decoded=decodeHomeGuideIndex(index, template);
    if(!Object.keys(releases.stories).length&&!releases.home)return decoded;
    const live=releases.home?.fields,base=decoded.ownerHome;
    const rows=live?.recommendations;
    const ownerHome=live?{...base,...live,cardNotes:{...base?.cardNotes,...live.cardNotes},
      tierConditions:{...base?.tierConditions,...live.tierConditions},tierPlacements:{...base?.tierPlacements,...live.tierPlacements},
      recommendations:rows?.length?[...rows,...(base?.recommendations??[]).filter(b=>!rows.some(r=>r.teamId===b.teamId))]:base?.recommendations}:base;
    return {...decoded,ownerHome,sections:[...createdSections(releases),...decoded.sections.map(s=>releasedSection(s,releases,season))],
      heroSections:decoded.heroSections.map(s=>releasedSection(s,releases,season))};
  }, [index, template, releases, season]);
  // The representative board on a tile and the board that owns its placement may differ.
  const liveTiers=useMemo(()=>{
    const placements=releases.home?.fields.tierPlacements;
    const badges=new Map<string,TierPlacementGroup>();
    if(overview&&placements)for(const comp of [...overview.comps,...overview.unranked??[]]){
      const moved=overviewPlacement(comp,placements);
      if(moved)for(const id of [comp.teamId,...overviewPlacementKeys(comp)])badges.set(id,moved.tier);
    }
    return badges;
  },[overview,releases.home]);
  const overviewTiers={...overview?.tierByBoard};
  for(const [id,tier] of liveTiers)if(tier==="unranked")delete overviewTiers[id];else overviewTiers[id]=tier;
  const overviewFeatures = overview?.featuresByBoard;
  const { session } = useOwnerSession();
  const legacy = useOwnerPageEditor<HomeFields>(patch && session?.isOwner && session.databaseConfigured ? { home: true } : undefined);
  const ownerEditor = workspace ? { ...workspace, enabled: true, available: true,
    previewFields: workspace.working, persist: workspace.persist } : legacy;
  const preview = ownerEditor.previewFields;
  const [inlineCopy, setInlineCopy] = useState<string>();
  const cardNotes = (ownerEditor.editing ? ownerEditor.working?.cardNotes : preview?.cardNotes) ?? ownerHome?.cardNotes;
  const tierConditions = (ownerEditor.editing ? ownerEditor.working?.tierConditions : preview?.tierConditions) ?? ownerHome?.tierConditions;
  const tierPlacements = (ownerEditor.editing ? ownerEditor.working?.tierPlacements : preview?.tierPlacements) ?? ownerHome?.tierPlacements;
  const workingRows = ownerEditor.editing && ownerEditor.working?.recommendations;
  const draftRows = preview?.recommendations ?? (workingRows && JSON.stringify(workingRows) !== JSON.stringify(ownerEditor.published?.recommendations) ? workingRows : releases.home?.fields.recommendations?.length ? ownerHome?.recommendations : undefined);
  const recommendations = patch && draftRows
    ? applyOwnerHomeRecommendations(baseRecommendations ?? publishedRecommendations,
      rekeyMovedBoardEdits(sections, draftRows), patch)
    : publishedRecommendations;
  const launchTransition = isLiveLaunchTransition(patch);
  const [fromItem, setFromItem] = useState(initialItem);
  const initialView = filterView(initial.view);
  const HomeTrends = initialView === "comp-trends" ? DirectTrends : InlineTrends;
  const [archiveReady, setArchiveReady] = useState(() =>
    initialView !== "regular" || initial.sort !== "category" || Boolean(initial.peek || initial.q || initial.category || initial.style || initial.cost));
  useLayoutEffect(() => {
    // Expand the directory from the existing index before return links restore scroll.
    if (!archiveReady) setArchiveReady(true);
  }, [archiveReady]);
  const [view, setView] = useState<View>(initialView);
  const [ratingFilter, setRatingFilter] = useState(initial.rating);
  const [preference, setPreference] = useState(() => recommendationMode(initial));
  const [gearPlan, setGearPlan] = useState(initial.gear);
  const [gearUnit, setGearUnit] = useState(initial.gearUnit ?? "");
  const [query, setQuery] = useState(initial.q ?? "");
  const [choices, setChoices] = useState<Choices>({
    [initialView]: { category: initial.category ?? "", style: initial.style ?? "", cost: Number(initial.cost) || 0 },
  });
  const [sort, setSort] = useState<GuideSort>(defaultSort(initialView, initial));
  const canEditCopy = ownerEditor.editing && !!ownerEditor.working && !ownerEditor.conflict &&
    (!workspace || preference === "auto" || view === "tier-wall" || sort === "category");
  // Close a completed/discarded inline form without resetting the current filters or scroll.
  const workspaceEditing = workspace?.editing, workspaceDirty = workspace?.unsaved;
  useEffect(() => {
    if (workspaceEditing === false || workspaceDirty === false) setInlineCopy(undefined);
  }, [workspaceEditing, workspaceDirty, view, sort]);
  const [layout, setLayout] = useState<ArchiveView>(() => archiveView(initial));
  const [latestLimit, setLatestLimit] = useState(initial.limit ? latestExpandedLimit : latestDefaultLimit);
  const nextLatestCard = useRef<HTMLAnchorElement>(null);
  const focusNextLatestCard = useRef(false);
  useLayoutEffect(() => {
    if (focusNextLatestCard.current && latestLimit === latestExpandedLimit) {
      focusNextLatestCard.current = false;
      nextLatestCard.current?.focus();
    }
  }, [latestLimit]);
  const [performance, setPerformance] = useState<FamilySort>(() => familySortFrom(initial));
  const [scope, setScope] = useState<GuideSearchScope>(initial.scope ?? "all");
  const [exclude, setExclude] = useState(initial.exclude);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const libraryRoot = useRef<HTMLDivElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const [homeComposing, setHomeComposing] = useState(false);
  const homeComposingRef = useRef(false);
  const keyboardGuide = useRef<HTMLAnchorElement | null>(null);
  const guideAnnouncement = useRef<HTMLSpanElement>(null);
  const restoredInlineQuery = useRef<string | null>((initial.q ?? "").trim() || null);
  const lastInlineSearchKey = useRef<string | null>(null);
  const filterPanel = useRef<HTMLDetailsElement>(null);
  const showingTrends = view === "comp-trends";
  const showingOverview = isHomeOverview(view);
  const recommendationTab = view === "regular" && sort === "recommended";
  const latest = view === "regular" && sort === "latest";
  const activeTab = homeTab({ view, sort });
  const needle = showingOverview ? "" : query.trim();
  const recommended = recommendationTab && !needle;
  const selections = choices[view] ?? emptyFilters;
  const active = latest || (recommendationTab && tierOrder.includes(selections.category)) ? { ...selections, category: "" } : selections;
  const { category, style, cost } = active;
  const styleKey = guideStyleKey(style);
  const hasFilter = Boolean(category || style || cost);
  const inputIntent = homeSearchIntent(needle, scope);
  const hasUnitQuery = Boolean(inputIntent.text && searchUnitIds(inputIntent.text, season).size);
  const intent = hasUnitQuery || inputIntent.scope !== scope ? inputIntent : { ...inputIntent, scope: "all" as const };
  const conditions = splitGuideConditions(needle);
  const firstCondition = conditions[0] ?? "";
  const modeSwitch = !homeComposing && searchModeSwitch(needle);
  const queryIssue = conditions.length > 1 ? boardSearchQuery(needle)?.invalid : undefined;
  const wearerSearch = conditions.map(guideCondition).some(clause => clause.wearer && !clause.excluded);
  const lookupNeeded = conditions.length === 1 || wearerSearch;
  const lookupTerm = latest || queryIssue || scope !== "all" ? "" : wearerSearch ? needle :
    guideCondition(firstCondition).excluded ? "" : firstCondition;
  const [retry, setRetry] = useState({ term: "", attempt: 0 });
  const lookup = useSiteSearch(lookupTerm, exclude, initialSearch, initial.exclude, true, {
    pending: homeComposing && conditions.length === 1, submission: retry.term === lookupTerm && retry.attempt ? { attempt: retry.attempt } : undefined,
  });
  const itemTerms = useMemo(() => makeItemSearchTerms(season.items, item => [item.name]), [season]);
  const [undoQuery, setUndoQuery] = useState<{ previous: string; next: string }>();
  const gearHits = !latest && !wearerSearch && lookup.phase === "ready" ? lookup.result.groups.find(group => group.kind === "gear")?.hits.filter(isHomeGear) ?? [] : [];
  const selectedGear = gearHits.length === 1 ? gearHits[0] : undefined;
  const equipmentQuery = Boolean(selectedGear || (conditions.length === 1 && gearHits.length));
  const extraGearTerms = selectedGear ? query.trimStart().slice(lookupTerm.length).replace(/^\s*[+＋]\s?/, "") : "";
  function changeSearchField(value: string) {
    // A new search starts globally. Keep deliberate refinements of the same search.
    if (!selectedGear && (!needle || !value.trim() || !value.startsWith(needle))) {
      clearHomeFilters();
      setScope("all");
      setExclude(undefined);
      setUndoQuery(undefined);
    }
    changeQuery(selectedGear ? lookupTerm + (value ? " + " + value : "") : value);
  }
  function homeLink(target: View, { category, style, cost }: Selections, targetSort: GuideSort, limit = latestLimit) {
    const link = (filters: GuideFilters) => {
      const href = guideNavigationHref("/", filters, fromItem);
      return ownerEditor.enabled ? href + (href.includes("?") ? "&" : "?") + "ownerEdit=1" : href;
    };
    if (isHomeOverview(target)) return link({ view: target });
    const archiveCategory = targetSort === "latest" || (target === "regular" && targetSort === "recommended" && tierOrder.includes(category)) ? "" : category;
    const ranking = target === "regular" && targetSort === "mean";
    const metric = ranking && performance.metric !== "mean" ? performance.metric : undefined;
    const direction = ranking && performance.direction !== (performance.metric === "mean" ? "asc" : "desc") ? performance.direction : undefined;
    return link({
      ...archiveParams(layout, targetSort, target === "hero-augments"),
      view: target === "hero-augments" ? target : undefined, q: query, category: archiveCategory,
      rec: (!ownerEditor.enabled || !!workspace) && target === "regular" && targetSort === "recommended" && (preference !== "auto" || ratingFilter)
        ? preference : undefined,
      rating: (!ownerEditor.editing || !!workspace) && target === "regular" && targetSort === "recommended" && !query ? ratingFilter : undefined,
      style, cost: cost ? String(cost) : undefined, sort: targetSort, scope, exclude, metric, direction,
      limit: targetSort === "latest" && limit === latestExpandedLimit ? "20" : undefined,
    });
  }
  const baseHome = homeLink(view, active, sort);
  const planParams = gearPlan && new URLSearchParams({ gear: gearPlan, ...(gearUnit.trim() && { gearUnit }) });
  const home = planParams ? baseHome + (baseHome.includes("?") ? "&" : "?") + planParams : baseHome;
  const hand = useMemo(() => planFromSearch(needle, season, itemTerms), [needle, season, itemTerms]);
  const planHref = baseHome + (baseHome.includes("?") ? "&" : "?") +
    new URLSearchParams({ gear: hand.gear, ...(hand.gearUnit && { gearUnit: hand.gearUnit }) });
  function startPlan(event: MouseEvent<HTMLAnchorElement>) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setFiltersOpen(false);
    setGearUnit(hand.gearUnit);
    setGearPlan(hand.gear);
  }
  // A visitor may be returning to a card on a different snapshot filter.
  // Only a later change made on this page should discard the return anchor.
  const homeUrl = useRef<string | null>(null);
  const restoring = useRef(false);
  function applyFilters(params: GuideFilters) {
    const tab = filterView(params.view);
    setView(tab);
    setGearPlan(params.gear);
    setGearUnit(params.gearUnit ?? "");
    setRatingFilter(params.rating);
    setLayout(archiveView(params));
    setPreference(recommendationMode(params));
    setFiltersOpen(false);
    if (isHomeOverview(tab)) return;
    restoredInlineQuery.current = (params.q ?? "").trim() || null;
    setQuery(params.q ?? "");
    setSort(defaultSort(tab, params));
    if (params.sort === "mean") setPerformance(familySortFrom(params));
    setLatestLimit(params.limit ? latestExpandedLimit : latestDefaultLimit);
    setScope(params.scope ?? "all");
    setExclude(params.exclude);
    setChoices(previous => ({ ...previous, [tab]: {
      category: params.category ?? "", style: params.style ?? "", cost: Number(params.cost) || 0,
    } }));
  }

  // Public snapshots contain the full index, but not every combination of filters.
  // Read the incoming URL before the first history write can erase the selection.
  const restoredSnapshot = useRef(false);
  useLayoutEffect(() => {
    // Suspense reconnects layout effects when the first search loads a board.
    // Reapplying the old URL then would overwrite the just-entered query.
    if (restoredSnapshot.current || window.location.pathname !== "/") return;
    restoredSnapshot.current = true;
    const query = new URLSearchParams(window.location.search);
    const params = parseGuideFilters(Object.fromEntries(query));
    const item = validItemLibraryReturn(query.get("fromItem"));
    if (JSON.stringify(params) === JSON.stringify(initial) && item === initialItem) return;
    restoring.current = true;
    setFromItem(item);
    applyFilters(params);
  }, []);
  // Input typed before hydration takes priority over the incoming filters.
  useLayoutEffect(() => {
    const first = (window as Window & { takeGuideSearch?: () => HTMLInputElement | undefined }).takeGuideSearch?.();
    const field = searchInput.current;
    if (!first || !field) return;
    if (first.value !== first.defaultValue) changeSearchField(first.value);
    if (first !== field && document.activeElement === document.body) {
      field.focus({ preventScroll: true });
    }
  }, []);

  useEffect(() => {
    if (restoring.current) { restoring.current = false; return; }
    const hash = window.location.hash;
    if (hash === "#comp-trends" && !showingTrends) return;
    const url = new URL(home, window.location.href);
    const current = new URLSearchParams(window.location.search);
    if (current.get("ownerEdit") === "1") url.searchParams.set("ownerEdit", "1");
    if (workspace) for (const field of ["back","at"]) {
      const v = current.get(field);
      if (v) url.searchParams.set(field,v);
    }
    if (showingTrends && current.has("trend")) url.searchParams.set("trend", current.get("trend")!);
    if (url.searchParams.get("view") === "tier-wall" && current.get("layout") === "cost") url.searchParams.set("layout", "cost");
    if (homeUrl.current !== null && homeUrl.current !== home && hash.startsWith("#guide-card-")) {
      url.hash = "";
    } else {
      url.hash = hash;
    }
    window.history.replaceState(window.history.state, "", url);
    homeUrl.current = home;
    window.dispatchEvent(new Event(guideNavigationChange));
  }, [home, showingTrends]);

  useEffect(() => {
    const restore = () => {
      if (window.location.pathname === "/") applyFilters(parseGuideFilters(Object.fromEntries(new URLSearchParams(window.location.search))));
    };
    const upgradeTrendAnchor = () => {
      if (window.location.pathname !== "/" || window.location.hash !== "#comp-trends") return;
      const current = new URLSearchParams(window.location.search);
      if (current.get("view") === "comp-trends") return;
      const url = guideNavigationHref("/", { view: "comp-trends" }, fromItem);
      window.location.replace(url + (current.get("ownerEdit") === "1" ? "&ownerEdit=1" : "") + "#comp-trends");
    };
    const frame = window.requestAnimationFrame(upgradeTrendAnchor);
    window.addEventListener("popstate", restore);
    window.addEventListener("hashchange", upgradeTrendAnchor);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("popstate", restore);
      window.removeEventListener("hashchange", upgradeTrendAnchor);
    };
  }, [fromItem]);

  useEffect(() => {
    if (!filtersOpen) return;
    const panel = filterPanel.current;
    const sheet = panel?.querySelector(".guide-filter-sheet");
    const narrow = window.matchMedia("(max-width: 580px)");
    // Desktop and mobile share the sheet, but expose different controls.
    const visibleControls = () => Array.from(sheet?.querySelectorAll<HTMLElement>(
      "button:not(:disabled), select:not(:disabled)",
    ) ?? []).filter(control => control.getClientRects().length);
    visibleControls()[0]?.focus({ preventScroll: true });
    const handlePointer = (event: PointerEvent) => {
      if (!panel?.contains(event.target as Node)) setFiltersOpen(false);
    };
    const handleFocus = (event: FocusEvent) => {
      if (!narrow.matches && !panel?.contains(event.target as Node)) setFiltersOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setFiltersOpen(false);
        panel?.querySelector("summary")?.focus();
      }
      if (event.key === "Tab" && narrow.matches) {
        const controls = visibleControls();
        const first = controls[0], last = controls.at(-1);
        const activeElement = document.activeElement;
        if (!first || !last) return;
        if (!sheet?.contains(activeElement) || activeElement === (event.shiftKey ? first : last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
      }
    };
    document.addEventListener("pointerdown", handlePointer);
    document.addEventListener("focusin", handleFocus);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("pointerdown", handlePointer);
      document.removeEventListener("focusin", handleFocus);
      document.removeEventListener("keydown", handleKey);
    };
  }, [filtersOpen]);

  const library = useMemo(() => {
    const regularFamilies = groupGuides(sections, season, () => undefined);
    const heroFamilies = groupGuides(heroSections, season, () => undefined);
    const familyBySection = new Map([...regularFamilies, ...heroFamilies]
      .flatMap(family => family.sections.map(section => [section.id, family] as const)));
    const prepare = (all: Section[]) => all.map(section => {
      const data = section.gameData ?? season;
      const teams = primaryFirst(sectionTeams(section).filter(board => !isArchivedRerollBoard(section, board.id)), section.primaryTeamId);
      const facet = guideFacets(section, teams[0], data);
      const family = familyBySection.get(section.id);
      const directoryRoutes = authoredDirectoryRoutes(section);
      const rows = guideFamilyRows(familyStats, data.id, section.id, teams, { includeGuideOnly: false });
      const familyBoards = guideFamilyBoardIds(familyStats, data.id, section.id, teams[0]?.id);
      const costsByBoard = new Map(teams.filter(team => guideBoardKind(section, team, teams[0]) !== "过渡")
        .map(team => [team.id, guideFacets(section, team, data).costs]));
      const rowCosts = (row: GuideFamilyStat) => data.units.filter(unit => row.carryIds.includes(unit.id)).map(unit => unit.cost);
      const costOptions = [...costsByBoard.values()].flat().concat(rows.flatMap(({stat}) => rowCosts(stat)));
      const playstyle = guidePlaystyle(section);
      const filterStyle = playstyle ?? facet.style;
      const stylesByBoard = new Map(teams.map(board => [board.id, guidePlaystyle(section, board) ?? filterStyle]));
      const searchTopic = section.category === "纹章阵容" ? "纹章 转职" : "";
      const curated = patch?.build ? guideEquipmentConditions(section, teams, data, patch.build) : undefined;
      return { section, data, teams, facet, family, directoryRoutes, rows, familyBoards, costsByBoard, rowCosts, costOptions, playstyle, filterStyle, stylesByBoard, searchTopic, curated, augment: heroAugmentForGuide(section) };
    });
    return { regular: prepare(sections), "hero-augments": prepare(heroSections) };
  }, [sections, heroSections, season, patch?.build]);

  const visible = useMemo(() => showingOverview ? [] : latest
    ? [...library.regular, ...library["hero-augments"]]
    : library[view], [library, latest, showingOverview, view]);
  const hasCurrentStats = currentRecommendationEvidence(familyStats, season.id, patch, recommendations?.reviewedRollingPatch);
  const familyDataEnd = Date.parse(familyStats.updatedAt ?? "");
  const patchStart = patch ? Date.parse(patch.effectiveAt) : NaN;
  const familyWindowNote = launchTransition && !familyStats.spansBuilds ? undefined
    : familyDataEnd < patchStart ? "上一版快照"
    : familyStats.spansBuilds ? "含跨构建对局"
    : undefined;
  const [expiredAt, setExpiredAt] = useState(0);
  const now = Math.max(checkedAt, expiredAt);
  const latestDeadline = !launchTransition ? previousRecommendationDeadline(homeFamilyStats, season.id, patch, now) : undefined;
  const previousFamilyStats = latestDeadline !== undefined ? homeFamilyStats : homeFamilyStats.previous;
  const previousDeadline = launchTransition ? undefined : latestDeadline ??
    (previousFamilyStats && previousRecommendationDeadline(previousFamilyStats, season.id, patch, now));
  useEffect(() => {
    if (previousDeadline === undefined) return;
    const timer = window.setTimeout(() => setExpiredAt(previousDeadline), Math.max(0, previousDeadline - Date.now()));
    return () => window.clearTimeout(timer);
  }, [previousDeadline]);
  const hasCurrentCore = !!patch && canRankRecommendations(coreStats, season.id, patch);
  const showArchiveCore = view === "regular" && !recommended;
  const showArchiveFamily = activeTab === "archive" && view === "regular" && sort !== "mean" &&
    (patch?.patchWindowDays !== undefined || hasCurrentCore);
  const familyBuild = familyStats.build ?? patch?.build;
  const archivePlacements = useMemo(() => {
    const ratings = new Map<string, GuideArchivePlacement<GuideCorePlacement>>();
    if (!showArchiveCore || !patch) return ratings;
    for (const { section, teams } of library.regular) {
      const reviewedRollingPatch = recommendations?.reviewedRollingPatch;
      const cores = guideDirectoryCorePlacements(section, teams, familyStats, reviewedRollingPatch);
      const samples = guideArchivePlacements(section, teams, familyStats, (section.gameData ?? season).id, patch, {
        rankable: showArchiveFamily, cores, reviewedRollingPatch,
      });
      for (const [id, sample] of samples) {
        ratings.set(id, sample);
      }
    }
    return ratings;
  }, [library.regular, patch, recommendations?.reviewedRollingPatch, season, showArchiveCore, showArchiveFamily]);
  const showTiers = view === "regular" && !recommendationTab && !latest;
  const tierFilter = showTiers ? category : "";
  const homeEntries = [...library.regular, ...library["hero-augments"]];
  const availableFacets = view === "regular" ? homeEntries : visible;
  const styles = new Map([...availableFacets.flatMap(entry => [...entry.stylesByBoard.values()]), style].filter(Boolean)
    .map(tag => [guideStyleKey(tag), tag.replace(/^([一二三])费/, (text, digit: string) => ("一二三".indexOf(digit) + 1) + "费")] as const));
  const costs = [...new Set([...availableFacets.flatMap(entry => entry.costOptions), ...(cost ? [cost] : [])])].sort((a,b) => a-b);
  const fixedRecommendations = new Map((recommendations?.fixedBoardRecommendations ?? []).map(record => [record.teamId, record]));
  function recommendationRules(batch: PatchRecommendationBatch | undefined, rows: HomeFields["recommendations"]) {
    const decisions = new Map((batch?.entries ?? []).map(record => [`${record.sectionId}:${record.teamId}`, record]));
    const homeOverrides = new Map(activeHomeRecommendationOverrides(batch, patch)
      .map(record => [`${record.sectionId}:${record.teamId}`, record]));
    const webSelections = new Set((rows ?? []).filter(record => record.override === "pin" || record.override === "include")
      .map(record => `${record.sectionId}:${record.teamId}`));
    const openingOrder = launchTransition ? new Map([...homeOverrides.values()].filter(record => record.launchEntry)
      .map((record, index) => [record.teamId, index])) : undefined;
    return { decisions, homeOverrides, webSelections, openingOrder };
  }
  const rules = recommendationRules(recommendations, draftRows ?? ownerHome?.recommendations);
  const { decisions, webSelections } = rules;
  function canShowBoard(section: Section, team: Team, activeRules = rules, forHome = recommended || showingTrends) {
    if (!forHome) return true;
    if (team.guideOnly) return false;
    const key = `${section.id}:${team.id}`;
    const override = activeRules.homeOverrides.get(key);
    if (override?.override === "exclude") return false;
    const status = activeRules.decisions.get(key)?.status;
    return override?.group === "featured" || activeRules.webSelections.has(key) || (status !== "review" && status !== "avoid");
  }
  const nextSelections = (target: View) => {
    if (isHomeOverview(target)) return emptyFilters;
    if (choices[target]) return choices[target]!;
    const entries = library[target];
    return {
      category: "",
      style: entries.some(entry => [...entry.stylesByBoard.values()].some(tag => guideStyleKey(tag) === styleKey)) ? style : "",
      cost: entries.some(entry => entry.costOptions.includes(cost)) ? cost : 0,
    };
  };
  const changeView = (event: MouseEvent<HTMLAnchorElement>, target: View, targetSort = sort) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setGearPlan(undefined);
    if (target === view && targetSort === sort) return;
    const selections = nextSelections(target);
    // A fresh history entry lets Next sync useSearchParams (including the tier wall layout).
    const nextUrl=new URL(event.currentTarget.href);
    if(workspace)for(const name of ["back","at"]){
      const value=new URLSearchParams(location.search).get(name);
      if(value)nextUrl.searchParams.set(name,value);
    }
    window.history.pushState({ homeGuideVisit: null }, "", nextUrl);
    window.dispatchEvent(new Event(guideNavigationChange));
    setChoices({ ...choices, [target]: selections });
    setFiltersOpen(false);
    setView(target);
    setSort(targetSort);
    setLatestLimit(latestDefaultLimit);
  };
  const choose = (next: Partial<Selections>) => setChoices(previous => ({
    ...previous, [view]: { ...(previous[view] ?? emptyFilters), ...next },
  }));
  const clearQuery = () => { restoredInlineQuery.current = null; lastInlineSearchKey.current = null; setQuery(""); setScope("all"); setExclude(undefined); searchInput.current?.focus(); };
  const [placementFocus, setPlacementFocus] = useState<{ teamId: string }>();
  function showPlacement(teamId: string) {
    if (!recommended || hasFilter) {
      window.history.pushState(window.history.state, "", guideNavigationHref("/", { sort: "recommended" }, fromItem));
      setQuery(""); setScope("all"); setExclude(undefined); setFiltersOpen(false);
      restoredInlineQuery.current = null;
      setChoices(previous => ({ ...previous, regular: emptyFilters }));
      setView("regular"); setSort("recommended");
    }
    setPlacementFocus({ teamId });
  }
  useEffect(() => {
    if (!placementFocus) return;
    const card = libraryRoot.current?.querySelector<HTMLAnchorElement>(`.home-patch-card-link[data-home-board="${CSS.escape(placementFocus.teamId)}"]`);
    if (card) {
      card.closest("article")?.querySelector<HTMLButtonElement>(".owner-home-card-action button")?.focus({ preventScroll: true });
      card.scrollIntoView({ block: "nearest" });
    }
  }, [placementFocus]);
  function changeQuery(value: string) {
    restoredInlineQuery.current = null;
    setQuery(value);
    if (scope !== "all" && !searchUnitIds(homeSearchIntent(value, "all").text, season).size) setScope("all");
  }

  function candidatesFor(entries: typeof visible, terms = conditions, recommendationsOnly = recommended) {
    if (queryIssue && terms === conditions) return [];
    const exclusions = new Map(terms.flatMap(term => {
      const clause = guideCondition(term);
      if (!clause.excluded) return [];
      const unitIds = searchUnitIds(clause.wearer?.unit ?? clause.term, season, true);
      const gear = guideSearchKey(clause.wearer?.item ?? clause.term);
      const itemIds = new Set(season.items.filter(item => itemTerms(item).some(name => guideSearchKey(name) === gear)).map(item => item.id));
      return [[term, { unitIds, itemIds }] as const];
    }));
    return entries.flatMap(entry => {
      const { section, data, teams, filterStyle, augment, searchTopic } = entry;
      const searchFamilies = recommendationsOnly && previousDeadline !== undefined && previousFamilyStats && previousFamilyStats !== homeFamilyStats
        ? [...entry.rows, ...guideFamilyRows(previousFamilyStats, data.id, section.id, teams, { includeGuideOnly: false })] : entry.rows;
      if (cost && !entry.costOptions.includes(cost)) return [];
      const searchTeams = primaryFirst(teams.filter(board => (!recommendationsOnly || canShowBoard(section, board)) &&
        (!style || matchesGuideStyle(entry.stylesByBoard.get(board.id) ?? filterStyle, style))), section.ownerPrimaryTeamId);
      if (!searchTeams.length) return [];
      const one = (term: string) => {
        const clause = guideCondition(term);
        const part = homeSearchIntent(clause.term, terms.length === 1 ? intent.scope : "all");
        const component = season.items.find(item => item.category === "component" && guideSearchKey(item.name) === guideSearchKey(part.text.replace(/^散件[：:]?\s*/, "")));
        const args: Parameters<typeof matchHomeGuide>[1] = {
        section, data, catalog: season, teams: searchTeams, style: filterStyle, category: searchTopic, augment, itemAliases, itemTerms, scope: part.scope, families: searchFamilies,
        timing: board => decisions.get(`${section.id}:${board.id}`)?.timing ??
          cardCopies?.authored.find(copy => copy.sectionId === section.id && copy.teamId === board.id)?.timing,
        isTransition: board => guideBoardKind(section, board, teams[0]) === "过渡",
        hasCarrySample: (board, id, stars) => guideCarryRows(data.id, section.id, board.id)
          .some(row => row.carryId === id && row.stars === stars && row.slots === 3 && row.games >= carryMinGames),
        };
        const excluded = exclusions.get(term);
        if (excluded) {
          const { unitIds, itemIds } = excluded;
          if (clause.wearer && (!unitIds.size || !itemIds.size)) return [];
          const byBoard = !unitIds.size && !itemIds.size;
          if (byBoard && !homeGuideFilter(part.text, season) && !openingCondition(part.text)) return [];
          const removed = byBoard || clause.wearer?.carry ? new Set(matchHomeGuide(part.text, args).map(hit => hit.board.id)) : undefined;
          return searchTeams.filter(board => removed ? !removed.has(board.id) : !board.pieces.some(piece =>
            (!unitIds.size || unitIds.has(piece.unitId)) && (!itemIds.size || piece.items.some(id => itemIds.has(id)))))
            .map(board => ({ board, rank: 1, kind: "board" as const, context: undefined, unitLabel: undefined, namedFamily: false }));
        }
        if (component) return searchTeams.flatMap(board => {
          const equipped = new Set(board.pieces.flatMap(piece => piece.items ?? []));
          const result = data.items.find(item => equipped.has(item.id) && (item.id===component.id || item.components?.includes(component.id)));
          return result ? [{board,rank:3,kind:"board" as const, context:`${component.name}可用于${result.name}`,unitLabel:undefined,namedFamily:false}] : [];
        });
        return matchHomeGuide(part.text,args);
      };
      const hits = terms.length ? terms.map(one) : [one("")];
      const matches = hits[0].flatMap(hit => {
        const subset = hits.slice(1).map(list => list.find(row => row.board.id===hit.board.id));
        if (subset.some(row=>!row)) return [];
        return [{...hit,rank:subset.reduce((sum,row)=>sum+(row?.rank??0),hit.rank),context:[...new Set([hit.context,...subset.map(row=>row?.context)].filter(Boolean))].join(" · ") || undefined,
          unitLabel:hit.unitLabel??subset.find(row=>row?.unitLabel)?.unitLabel}];
      }).sort((a,b)=>b.rank-a.rank).filter(({ board }) => !cost || entry.costsByBoard.get(board.id)?.includes(cost) ||
        entry.rows.some(row => row.team.id === board.id && entry.rowCosts(row.stat).includes(cost)));
      if ((needle || cost) && !matches.length) return [];
      const head = matches[0];
      return [{ ...entry, team: head?.board ?? searchTeams[0], matches, rank: head?.rank ?? 0, context: head?.context, unitLabel: head?.unitLabel }];
    });
  }

  const gearExamples = selectedGear ? candidatesFor(visible, conditions.slice(1), false).flatMap(entry => {
    const { section, teams, data, playstyle } = entry;
    if (!sameEdition(data.id, season.id)) return [];
    const unitIndex = new Map(data.units.map(unit => [unit.id, unit]));
    const { lowCosts } = siteSearchIntent(lookupTerm);
    return equippedGuideRoutes(section, teams, entry.matches.map(match => match.board), selectedGear.id,
      unitIndex, selectedGear.gear.exclude, lowCosts).map(({ board, wearers, population }) => {
      const stage = board.id === teams[0].id ? population + "级" : guideBoardName(board);
      const wearerNames = [...new Set(wearers.map(unit => unit.name))];
      return {
        id: board.id, name: guideTitleWithoutPlaystyle(boardTitle(section, board), playstyle), image: wearers[0].image,
        detail: stage + " · " + wearerNames.join("、") + "携带",
        href: guideLink(section, board.id, homeGuideReturn(home, "gear-" + board.id, board.id)),
      };
    });
  }) : [];
  const isHeroList = view === "hero-augments";
  const ranked = sort === "mean" && view === "regular";
  const comparisonEntries = ranked && hasCurrentStats ? visible.map(entry => ({
    ...entry,
    rows: guideFamilyRows(familyStats, entry.data.id, entry.section.id, entry.teams, { includeSmallSamples: true, includeGuideOnly: false }),
  })) : visible;
  const candidates = equipmentQuery && !ranked ? [] : candidatesFor(comparisonEntries);
  const regularDirectory = view === "regular" && sort === "category";
  const seen = new Set<string>();
  type Candidate = (typeof candidates)[number];
  type Result = Candidate & { siblings: Candidate[]; family?: GuideFamily };
  const canUseUnmatchedLead = !recommended && !needle && !cost && !style;
  const directoryFamily = (entry: Candidate) =>
    regularDirectory && standaloneDirectoryGuide(entry.section.id) ? undefined : entry.family;
  const grouped = latest ? [] : candidates.flatMap<Result>(candidate => {
    const family = directoryFamily(candidate);
    if (!family) return [{ ...candidate, siblings: [] }];
    if (seen.has(family.lead.section.id)) return [];
    seen.add(family.lead.section.id);
    const related = candidates.filter(entry => directoryFamily(entry) === family);
    const mostRelevant = related.reduce((best, entry) => entry.rank > best.rank ? entry : best);
    const head = mostRelevant.rank ? mostRelevant : related.find(entry => entry.section.id === family.lead.section.id &&
      (canUseUnmatchedLead || entry.matches.some(match => match.board.id === family.lead.team.id))) ?? related[0];
    const team = !head.rank && head.section.id === family.lead.section.id &&
      (canUseUnmatchedLead || head.matches.some(match => match.board.id === family.lead.team.id)) ? family.lead.team : head.team;
    return [{ ...head, team, siblings: related.filter(entry => entry !== head) }];
  });
  const carryQuery = intent.scope === "carry" && needle ? searchUnitIds(intent.text, season) : undefined;
  const matchingRows = (entry: Candidate) => entry.rows.flatMap(({ stat, boards }) => {
    if (entry.directoryRoutes.length && !entry.directoryRoutes.some(route => route.teamId === stat.teamId)) return [];
    if ((cost && !entry.rowCosts(stat).includes(cost)) || (carryQuery && !stat.carryIds.some(id => carryQuery.has(id)))) return [];
    const hits = boards.flatMap(board => {
      if (!ranked && isApprovedSystemSample(archivePlacements.get(board.id)?.core)) return [];
      const hit = entry.matches.find(match => match.board.id === board.id && (!match.namedFamily || familyNameMatches(stat, intent.text)));
      return hit ? [{ board, rank:hit.rank }] : [];
    }).sort((a,b) => b.rank-a.rank);
    if (!hits.length) return [];
    return [{ stat, team:hits[0].board, boards:hits.map(hit => hit.board) }];
  });
  const boardTier = (section: Section, team: Team | undefined, stat?: Pick<GuideFamilyStat, "games" | "mean"> & { winRate?: number }) =>
    guideDirectoryTier(stat, decisions.get(`${section.id}:${team?.id}`)?.status);
  const comparedBoards = new Set<string>();
  const statsRows: GuideStatsTableRow[] = ranked ? candidates.flatMap(entry =>
    matchingRows(entry).filter(({team, stat}) => !tierFilter ||
      tierLabels[boardTier(entry.section, team, hasCurrentStats ? stat : undefined)] === tierFilter).map(match => ({ ...match, entry }))
  ).sort((a, b) => {
    const leftCountOnly = a.stat.games < 100, rightCountOnly = b.stat.games < 100;
    if (leftCountOnly && rightCountOnly) return b.stat.games - a.stat.games;
    if (leftCountOnly !== rightCountOnly) return leftCountOnly ? 1 : -1;
    return compareGuideFamilyPerformance(a.stat, b.stat, performance.metric, performance.direction, familyStats.totalFinishes);
  })
    .map(({ stat, team, entry }) => {
      const { section, data, playstyle } = entry;
      const notes = readingNotes(section, team, data);
      const name = guideTitleWithoutPlaystyle(displayGuideName(stat.name), playstyle);
      const decision = decisions.get(`${section.id}:${team.id}`);
      const advice = decision?.status === "recommended" || decision?.status === "conditional" ? decision.note : notes.opening;
      const context = entry.matches.find(match => match.board.id === team.id)?.context;
      const roster = guideRoster(team, data, notes.roles);
      const cores = roster.filter(({ role }) => role === "主C" || role === "主输出" || role === "主坦");
      const tank = cores.find(({ role }) => role === "主坦");
      const carry = cores.find(({ role }) => role !== "主坦") ?? roster.find(({ unit }) => stat.carryIds.includes(unit.id));
      const ordered = [carry, tank, ...cores, ...roster].filter(item => item !== undefined);
      const portraits = [...new Map(ordered.map(({ unit }) => [unit.id, unit])).values()].slice(0, 4);
      const cardId = section.id + "-stats-" + stat.clusterId;
      const href = guideLink(section, team.id, homeGuideReturn(home, cardId, team.id));
      comparedBoards.add(team.id);
      return {
        id: "guide-card-" + cardId, name, note: displayTraitNames(context || homeOpening(advice, name)), tier: boardTier(section, team, hasCurrentStats ? stat : undefined),
        style: playstyle ?? (entry.filterStyle?.includes("慢搜") ? "慢搜" : undefined),
        link: <a className="guide-stats-link" href={href} data-home-board={team.id}>{name}</a>,
        units: portraits.map(unit => <span className="guide-stats-unit" key={unit.id} title={unit.name}>
          <img className={"cost-" + unit.cost} src={unit.image} alt={unit.name} width={38} height={38} loading="lazy" />
          <span aria-hidden="true">{unit.id === "renata-glasc" ? "烈娜塔" : unit.name.split(" · ")[0]}</span>
        </span>),
        games: stat.games, mean: stat.games < 100 ? null : stat.mean,
        pickRate: stat.games < 100 ? null : familyMetricValue(stat, "pickRate", familyStats.totalFinishes),
        topFourRate: stat.games < 100 ? null : familyMetricValue(stat, "topFourRate"),
        winRate: stat.games < 100 ? null : familyMetricValue(stat, "winRate"),
      };
    }) : [];
  const nativeSectionIds = new Set(statsRows.map(row => row.id.replace(/^guide-card-/, "").split("-stats-")[0]));
  const coreSortMetric = performance.metric === "pickRate" ? "mean" : performance.metric;
  const coreSortDirection = performance.metric === "pickRate" ? "asc" : performance.direction;
  const coreStatsRows: GuideStatsTableRow[] = ranked ? candidates.flatMap(entry => {
    if (nativeSectionIds.has(entry.section.id) || entry.section.category === heroAugmentCategory) return [];
    const primaryBoard = entry.team;
    if (!primaryBoard) return [];
    const core = archivePlacements.get(primaryBoard.id)?.core;
    if (!core || core.mean === undefined || core.topFourRate === undefined || core.winRate === undefined) return [];
    const tier = boardTier(entry.section, primaryBoard, { games: core.games, mean: core.mean, winRate: core.winRate });
    if (tierFilter && tierLabels[tier] !== tierFilter) return [];
    return [{ entry, team: primaryBoard, core, tier }];
  }).sort((a, b) => {
    const pick = (row: { core: { mean?: number; topFourRate?: number; winRate?: number; games: number } }) =>
      coreSortMetric === "mean" ? (row.core.mean ?? 9)
        : coreSortMetric === "topFourRate" ? (row.core.topFourRate ?? 0)
        : (row.core.winRate ?? 0);
    const diff = pick(a) - pick(b);
    return (coreSortDirection === "asc" ? diff : -diff) || b.core.games - a.core.games;
  }).map(({ entry, team, core, tier }) => {
    const { section, data, playstyle } = entry;
    const notes = readingNotes(section, team, data);
    const name = guideTitleWithoutPlaystyle(displayGuideName(section.title), playstyle);
    const decision = decisions.get(`${section.id}:${team.id}`);
    const decisionNote = decision?.status === "recommended" || decision?.status === "conditional" ? decision.note : undefined;
    const advice = decisionNote?.trim() || sourceSummary(section) || notes.opening;
    const context = entry.matches.find(match => match.board.id === team.id)?.context;
    const sampleBoardId = core.conditions?.teamId ?? team.id;
    const overviewTier = core.systemSample ? compTiers.find(item => item.id === overviewTiers?.[sampleBoardId]) : undefined;
    const roster = guideRoster(team, data, notes.roles);
    const cores = roster.filter(({ role }) => role === "主C" || role === "主输出" || role === "主坦");
    const tank = cores.find(({ role }) => role === "主坦");
    const carry = cores.find(({ role }) => role !== "主坦") ?? roster[0];
    const ordered = [carry, tank, ...cores, ...roster].filter(item => item !== undefined);
    const sampleUnits = guideStatsPortraitIds(core).map(id => data.units.find(unit => unit.id === id)).filter(unit => unit !== undefined);
    const portraits = (sampleUnits.length ? sampleUnits : [...new Map(ordered.map(({ unit }) => [unit.id, unit])).values()]).slice(0, 4);
    const cardId = section.id + "-core-stats";
    const href = guideLink(section, team.id, homeGuideReturn(home, cardId, team.id));
    comparedBoards.add(team.id);
    return {
      id: "guide-card-" + cardId, name, note: displayTraitNames(context || homeOpening(advice, name)), tier, overviewTier,
      style: playstyle ?? (entry.filterStyle?.includes("慢搜") ? "慢搜" : undefined),
      link: <a className="guide-stats-link" href={href} data-home-board={team.id}>{name}</a>,
      units: portraits.map(unit => <span className="guide-stats-unit" key={unit.id} title={unit.name}>
        <img className={"cost-" + unit.cost} src={unit.image} alt={unit.name} width={38} height={38} loading="lazy" />
        <span aria-hidden="true">{unit.id === "renata-glasc" ? "烈娜塔" : unit.name.split(" · ")[0]}</span>
      </span>),
      features: <GuideFeatureBadges features={overviewFeatures?.[sampleBoardId]} />,
      games: core.games, mean: core.mean ?? null,
      pickRate: null, topFourRate: core.topFourRate ?? null, winRate: core.winRate ?? null,
    };
  }) : [];
  type Card = Result & { rating?: Pick<GuideFamilyStat, "mean" | "games"> & Partial<Pick<GuideFamilyStat, "topFourRate" | "winRate">>;
    core?: GuideCorePlacement; routeName?: string; clusterId?: GuideFamilyStat["clusterId"]; routes?: Team[]; cardId: string;
    newBranch?: string; tier: ReturnType<typeof recommendationTier> };
  const showReview = !launchTransition && (Boolean(needle) || (view === "regular" && sort === "category"));
  const reviewFor = (sectionId: string, teamId?: string) => {
    const record = showReview && teamId ? decisions.get(`${sectionId}:${teamId}`) : undefined;
    return record?.status === "review" ? record : undefined;
  };
  const canToggleLayout = activeTab === "archive" && !ranked && !ownerEditor.editing;
  const compact = canToggleLayout && layout.layout === "compact";
  const archiveOrder = canToggleLayout && !latest ? layout.order : undefined;
  function cardPerformance({ section, team, teams, augment, core: matchedCore, rating: matchedRating }: Card) {
    const review = reviewFor(section.id, team?.id);
    const archiveRegular = showArchiveFamily && !augment && section.category !== heroAugmentCategory;
    const native = archiveRegular && team ? archivePlacements.get(team.id)?.family : undefined;
    const nativeUnderReview = native && [team?.id, native.teamId ?? teams[0]?.id]
      .some(id => decisions.get(`${section.id}:${id}`)?.status === "review");
    const familySample = nativeUnderReview ? undefined : native;
    const core = familySample ? undefined : matchedCore;
    const approvedCore = isApprovedSystemSample(core);
    const belowCoreDisplay = !!core && core.games <= 500 && !approvedCore;
    const sample = familySample ?? (archiveRegular && !core ? undefined : matchedRating);
    const hiddenOnLaunch = launchTransition && (review || belowCoreDisplay ||
      (familySample ? recommendationTier(familySample) === "review" : matchedRating && !hasHomeRecommendationSample(matchedRating)));
    const rating = hiddenOnLaunch || (review && !core) ? undefined : sample;
    const shownMean = rating && rating.mean !== null &&
      (core ? !belowCoreDisplay : recommendationTier(rating) !== "review") ? rating.mean : undefined;
    return { review, familySample, core, approvedCore, rating, shownMean };
  }
  const latestCards = latest ? candidates.flatMap<Card & { activityAt: number }>(entry => {
    const activity = latestGuideActivity(entry.section, entry.teams.filter(team => !team.guideOnly));
    if (!activity) return [];
    const branch = activity.branch && (!needle && !style && !cost ||
      entry.matches.some(match => match.board.id === activity.branch?.id)) ? activity.branch : undefined;
    const team = branch ?? entry.team;
    const core = archivePlacements.get(team.id)?.core;
    const rows = hasCurrentStats ? matchingRows(entry).filter(row => row.team.id === team.id) : [];
    const rating = rows.length === 1 ? rows[0].stat : core?.mean === undefined ? undefined : { ...core, mean: core.mean };
    const hit = entry.matches.find(match => match.board.id === team.id);
    return [{ ...entry, team, siblings: [], rating, core: rows.length === 1 ? undefined : core,
      clusterId: rows.length === 1 ? rows[0].stat.clusterId : undefined,
      cardId: entry.section.id, routeName: entry.section.title, newBranch: branch && guideBoardName(branch),
      context: hit?.context, unitLabel: hit?.unitLabel, tier: boardTier(entry.section, team, rating), activityAt: activity.at }];
  }).sort((a, b) => b.activityAt - a.activityAt || a.cardId.localeCompare(b.cardId)) : [];
  const results = latest ? latestCards.slice(0, latestLimit) : (ranked && !needle) || recommended ? [] : grouped.flatMap<Card>(entry => {
    const primaryCard = { ...entry, cardId: entry.section.id, tier: "review" as const };
    if (isHeroList) {
      const rows = hasCurrentStats ? entry.rows.filter(({ stat, boards }) =>
        stat.heroAugment && boards.some(board => board.id === entry.team?.id)) : [];
      const core = entry.team && guideDirectoryCorePlacements(entry.section, entry.teams, familyStats,
        recommendations?.reviewedRollingPatch, { systemOnly: true }).get(entry.team.id);
      const rating = core?.mean !== undefined ? { ...core, mean: core.mean } : rows.length === 1 ? rows[0].stat : undefined;
      return [{ ...primaryCard, rating, core }];
    }
    const cards: Card[] = [];
    for (const route of [entry, ...entry.siblings]) {
      const focus = route.team;
      const matches = hasCurrentStats ? matchingRows(route) : [];
      if (route.directoryRoutes.length) {
        for (const { teamId, directoryTitle } of route.directoryRoutes) {
          const belongs = (board: Team) => authoredDirectoryRoute(route.section, board.id)?.teamId === teamId;
          const hit = route.matches.find(result => result.board.id === teamId) ??
            route.matches.find(result => belongs(result.board));
          if (!hit) continue;
          const choices = route.teams.filter(board => belongs(board) && boardLevel(route.section, board) === boardLevel(route.section, hit.board) &&
            (!needle || route.matches.some(match => match.board.id === board.id)));
          const core = archivePlacements.get(teamId)?.core;
          const rating = matches.find(match => match.team.id === teamId)?.stat ??
            (core?.mean !== undefined ? { ...core, mean: core.mean } : undefined);
          cards.push({
            ...entry, ...route, team: hit.board, core, rating, routeName: directoryTitle,
            routes: choices.length > 1 ? choices : undefined,
            cardId: route.section.id + "-" + teamId, rank: hit.rank, context: hit.context,
            unitLabel: hit.unitLabel, tier: boardTier(route.section, hit.board, rating),
          });
        }
        continue;
      }
      const includesBoard = (boards: Team[], team?: Team) => boards.some(board => board.id === team?.id);
      for (const match of matches) {
        const isFocus = includesBoard(match.boards, focus);
        const hit = route.matches.find(result => result.board.id === match.team.id);
        if (needle && !isFocus && (!hit || hit.rank < route.rank)) continue;
        const team = isFocus ? focus : match.team;
        const tier = boardTier(route.section, team, hasCurrentStats ? match.stat : undefined);
        const routes = match.stat.landingTeamId && match.boards.some(board =>
          boardLevel(route.section, board) !== boardLevel(route.section, team)) ? match.boards : undefined;
        cards.push({ ...entry, ...route, team, routes, tier, rating: match.stat,
          context: isFocus ? route.context : hit?.context, unitLabel: isFocus ? route.unitLabel : hit?.unitLabel,
          routeName: displayGuideName(match.stat.name), clusterId: match.stat.clusterId,
          cardId: isFocus && !cards.some(card => card.cardId === route.section.id) ? route.section.id : route.section.id + "-family-" + match.stat.clusterId });
      }
      if (matches.some(match => includesBoard(match.boards, focus))) continue;
      // A rated upgrade card already represents the explicitly authored route.
      const ratedStageCoversFocus = focus && route.section.reroll?.stages.some(stage =>
        stage.boardRole === "stage" && stage.parentTeamId === focus.id &&
        cards.some(card => card.section.id === route.section.id && card.clusterId && card.team?.id === stage.teamId));
      if (ratedStageCoversFocus) continue;
      const core = focus && archivePlacements.get(focus.id)?.core;
      if (focus && route.familyBoards.has(focus.id) && !core) {
        if (!cards.length && route === entry) cards.push(primaryCard);
        continue;
      }
      const rating = core?.mean !== undefined ? { ...core, mean: core.mean } : undefined;
      if (route !== entry && !rating) continue;
      cards.push({ ...entry, ...route, tier: boardTier(route.section, focus, rating), core, rating, cardId: route.section.id });
    }
    return cards.filter(card => (!tierFilter || tierLabels[card.tier] === tierFilter) &&
      (!ranked || !card.team || !comparedBoards.has(card.team.id)));
  });
  if (!latest && !isHeroList) results.sort((a, b) => {
    const relevance = needle && tierFilter !== backupCategory ? b.rank - a.rank : 0;
    const tier = tierOrder.indexOf(tierLabels[a.tier]) - tierOrder.indexOf(tierLabels[b.tier]);
    if (relevance || tier) return relevance || tier;
    const source = a.tier === "secondary" ? 0 : Number(!!a.core) - Number(!!b.core);
    return source || (a.rating?.mean ?? 9) - (b.rating?.mean ?? 9) ||
      (b.rating?.games ?? 0) - (a.rating?.games ?? 0);
  });
  else if (isHeroList && needle) results.sort((a, b) => b.rank - a.rank);
  const archiveCards = archiveOrder ? sortedArchive(results, archiveOrder, card => {
    const { shownMean, rating } = cardPerformance(card);
    return { games: rating?.games, mean: shownMean, topFourRate: shownMean == null ? undefined : rating?.topFourRate,
      winRate: shownMean == null ? undefined : rating?.winRate };
  }) : results;
  const byCategory = !archiveOrder && regularDirectory && !needle;
  const directory = regularDirectory ? directoryCards(archiveCards, !needle && !hasFilter) : { cards: archiveCards, cold: [] };
  const heroConditionGroup = isHeroList && results.length > 0 && results.every(({ augment, curated }) =>
    augment && curated?.rows.some(row => row.id === augment.id));
  const categoryGroups = new Map<string, DirectoryCard<Card>[]>();
  for (const entry of directory.cards) {
    const categoryName = byCategory ? tierLabels[entry.tier] : heroConditionGroup ? "海克斯定阵" : "";
    const group = categoryGroups.get(categoryName);
    if (group) group.push(entry);
    else categoryGroups.set(categoryName, [entry]);
  }
  const groups = [...categoryGroups].sort(([a], [b]) => tierOrder.indexOf(a) - tierOrder.indexOf(b));
  const groupLinks = byCategory && groups.length > 1 ? groups.map(([name], index) => ({
    label: name, id: name === backupCategory ? "backup-guides" : "guide-group-" + index,
  })) : [];

  type HomeEntry = typeof library.regular[number] & { matches?: Candidate["matches"] };
  type HomeSelection = {
    entry: HomeEntry; team: Team; group: RecommendationGroup; defaultGroup?: RecommendationGroup; familyId: string; rating: HomeRecommendationRating;
    guideFamily?: string;
    relatedFamilyIds?: string[];
    systemCore?: boolean | "approved";
    dataTier?: RecommendationCard["tier"];
    strategy?: string; exact?: Candidate["matches"][number]; decision?: PatchRecommendation;
    override?: PatchRecommendation["override"]; pinOrder?: number; position?: number; launchOrder?: number; upgradeTeam?: Team;
  };

  function homeRouteContext(entry: HomeEntry, team: Team, manual = false, activeDecisions = decisions) {
    const { section, data } = entry;
    const isHero = section.category === heroAugmentCategory;
    const exact = entry.matches?.find(match => match.board.id === team.id);
    const facet = guideFacets(section, team, data);
    const strategy = guideStrategyLabel(section, team, data, entry.teams[0]);
    const decision = activeDecisions.get(`${section.id}:${team.id}`);
    const inferredGroup = recommendationGroup(entry.playstyle ?? strategy ?? facet.style, facet.costs, guideRollLevel(section, team));
    const assignedGroup = decision?.group === "featured" ? undefined : decision?.group;
    const defaultGroup = isHero ? "heroAugment" : inferredGroup ?? assignedGroup ??
      (manual ? boardLevel(section, team) >= 9 ? "fast9" : "fast8" : undefined);
    if (!defaultGroup || (!isHero && defaultGroup === "heroAugment")) return;
    const group = decision?.group && recommendationGroupAllowsGuide(decision.group, isHero) ? decision.group : defaultGroup;
    return { group, defaultGroup, guideFamily: entry.family?.lead.section.id, strategy: group !== "featured" && !isHero && inferredGroup && group !== inferredGroup ? undefined : strategy, exact, decision };
  }

  function homeRouteCandidates(batch: GuideFamilySnapshot | undefined, entries: HomeEntry[], useOwnerOverrides: boolean, activeRules = rules): HomeSelection[] {
    const { homeOverrides, webSelections, decisions, openingOrder } = activeRules;
    return entries.flatMap(entry => {
      const { section, data } = entry;
      const isHero = section.category === heroAugmentCategory;
      // Keep the family ID for deduplication and trend links when the card uses a core sample.
      const families = !batch ? [] : guideFamilyRows(batch, data.id, section.id, entry.teams,
        { includeGuideOnly: false, includeTrendOnly: useOwnerOverrides });
      const systemCores = useOwnerOverrides
        ? guideDirectoryCorePlacements(section, entry.teams, familyStats, recommendations?.reviewedRollingPatch, { systemOnly: true })
        : undefined;
      const allows = (board: Team) => canShowBoard(section, board, activeRules, true) &&
        (!entry.matches || entry.matches.some(match => match.board.id === board.id));
      function ownerOverride(board: Team) {
        const key = `${section.id}:${board.id}`;
        const record = homeOverrides.get(key);
        if (record?.group === "featured" && record.override !== "exclude") return record;
        if (!useOwnerOverrides) return;
        if (record?.override !== "pin" && record?.override !== "include") return;
        if (webSelections.has(key)) return record;
        const keepOpeningBoard = record.launchEntry && (launchTransition || record.retainWithoutStats);
        // A native landing board can be a formation even if the share route calls it a phase.
        if (!keepOpeningBoard && guideBoardKind(section, board, entry.teams[0]) === "过渡" &&
            !entry.rows.some(row => row.stat.landingTeamId === board.id)) return;
        return record;
      }
      function featuredFamilyIds(team: Team) {
        const snapshot = batch ?? homeFamilyStats;
        if (snapshot.seasonId !== data.id) return [];
        return [...snapshot.rows, ...(snapshot.smallSamples ?? [])].filter(stat =>
          stat.sectionId === section.id && isHero === Boolean(stat.heroAugment) &&
          familyBoardIds(stat, entry.teams[0]?.id).includes(team.id)).map(stat => String(stat.clusterId));
      }

      const routes = families.flatMap<HomeSelection>(({ stat, team: anchor, boards }) => {
        if (isHero !== Boolean(stat.heroAugment) || !canShowBoard(section, anchor, activeRules, true) ||
            boards.some(board => board.id === stat.landingTeamId && !canShowBoard(section, board, activeRules, true))) return [];
        const eligible = boards.filter(board => allows(board) && families.filter(row =>
          row.boards.some(option => option.id === board.id)).length === 1);
        const featured = eligible.filter(board => ownerOverride(board)?.group === "featured");
        const regular = eligible.filter(board => !featured.includes(board));
        const regularBoard = regular.filter(board => ownerOverride(board)?.position !== undefined)
          .sort((a, b) => ownerOverride(a)!.position! - ownerOverride(b)!.position!)[0] ??
          regular.filter(board => ownerOverride(board)?.override === "pin")
          .sort((a, b) => (ownerOverride(a)?.pinOrder ?? 0) - (ownerOverride(b)?.pinOrder ?? 0))[0] ??
          regular.find(board => ownerOverride(board)?.override === "include") ??
          regular.find(board => board.id === section.ownerPrimaryTeamId) ??
          regular.find(board => {
            const status = decisions.get(`${section.id}:${board.id}`)?.status;
            return status === "recommended" || status === "conditional";
          }) ?? regular[0];
        return (regularBoard ? [...featured, regularBoard] : featured).flatMap(team => {
          const override = ownerOverride(team);
          const context = homeRouteContext(entry, team, !!override, decisions);
          if (!context) return [];
          const core = systemCores?.get(team.id);
          const preferred = isApprovedSystemSample(core) && core?.mean !== undefined ? { ...core, mean: core.mean } : undefined;
          const identity = { sectionId: section.id, teamId: team.id, name: stat.name, carryId: stat.carryIds[0] };
          const rating = preferred ? { ...preferred, ...identity,
            sampleScope: [preferred.patch, preferred.sampleScope].filter(Boolean).join(" · "),
          } : stat.trendOnly ? identity : { ...stat, ...identity };
          const upgradeTeam = context.group === "fast8" && stat.landingTeamId === team.id && eligible.includes(anchor) &&
            boardLevel(section, anchor) > boardLevel(section, team) ? anchor : undefined;
          return [{ entry, team, rating, familyId: String(stat.clusterId), ...context,
            systemCore: preferred ? "approved" : undefined,
            relatedFamilyIds: context.group === "featured" ? featuredFamilyIds(team) : undefined,
            override: override?.override, pinOrder: override?.pinOrder, position: override?.position, launchOrder: openingOrder?.get(team.id), upgradeTeam }];
        });
      });

      for (const team of entry.teams) {
        const override = ownerOverride(team);
        const core = systemCores?.get(team.id);
        const mean = core?.mean;
        const systemCore = core?.systemSample === true && mean !== undefined;
        const coreAnchor = systemCore ? core.conditions?.teamId : undefined;
        const sameSystem = core && routes.find(route => route.systemCore === "approved" &&
          "url" in route.rating && route.rating.url === core.url);
        if ((!override && (coreAnchor !== team.id || sameSystem)) || !allows(team) ||
          routes.some(route => route.team.id === team.id)) continue;
        const context = homeRouteContext(entry, team, !!override, decisions);
        if (!context) continue;
        const name = section.reroll?.entryTeamId === team.id ? section.title : boardTitle(section, team);
        const identity = { sectionId: section.id, teamId: team.id, name };
        const rating = systemCore ? {
          ...identity, url: core.url, games: core.games, mean, topFourRate: core.topFourRate, winRate: core.winRate,
          date: core.date, sampleNote: core.sampleNote, sampleScope: [core.patch, core.sampleScope].filter(Boolean).join(" · "),
        } : identity;
        routes.push({ entry, team, rating, familyId: sameSystem?.familyId ?? coreAnchor ?? team.id,
          systemCore: isApprovedSystemSample(core) ? "approved" : systemCore, ...context, override: override?.override,
          relatedFamilyIds: context.group === "featured" ? featuredFamilyIds(team) : undefined,
          pinOrder: override?.pinOrder, position: override?.position, launchOrder: openingOrder?.get(team.id) });
      }
      return routes;
    });
  }

  function selectHomeRoutes(candidates: HomeSelection[], batch: GuideFamilySnapshot | undefined, entries: HomeEntry[],
    useOwnerOverrides: boolean, activeRules = rules, ranked?: HomeSelection[]) {
    const selectedMainRoutes = new Set(candidates.filter(route => route.group !== "featured" &&
      route.team.id === route.entry.section.ownerPrimaryTeamId && homeRecommendationEligible(route.rating))
      .map(route => route.entry.section.id + ":" + route.group));
    const selected = ranked
      ? selectRecommendationRoutes<HomeSelection>(candidates, ranked)
      : selectRecommendationRoutes(candidates.filter(route => route.override ||
        route.team.id === route.entry.section.ownerPrimaryTeamId || !selectedMainRoutes.has(route.entry.section.id + ":" + route.group)));
    if (!useOwnerOverrides || !retainedHomeSelections?.length) return selected;
    const sectionsOnHome = new Set(selected.map(route => route.entry.section.id));
    const homeOverrides = new Map(activeRules.homeOverrides);
    const webSelections = new Set(activeRules.webSelections);
    const missing = new Set<string>();
    const missingSections = new Set<string>();
    for (const { sectionId, teamId } of retainedHomeSelections) {
      const key = `${sectionId}:${teamId}`;
      const decision = activeRules.decisions.get(key);
      if (sectionsOnHome.has(sectionId) || !decision?.tier || decision.override) continue;
      missing.add(key);
      missingSections.add(sectionId);
      homeOverrides.set(key, { ...decision, override: "include" });
      webSelections.add(key);
    }
    if (!missing.size) return selected;
    const familiesOnHome = new Set(selected.flatMap(route => [route.familyId, ...(route.relatedFamilyIds ?? [])]));
    const missingEntries = entries.filter(entry => missingSections.has(entry.section.id));
    const extras = homeRouteCandidates(batch, missingEntries, true, { ...activeRules, homeOverrides, webSelections })
      .filter(route => missing.has(`${route.entry.section.id}:${route.team.id}`) &&
        ![route.familyId, ...(route.relatedFamilyIds ?? [])].some(id => familiesOnHome.has(id)));
    return [...selected, ...selectRecommendationRoutes(extras)];
  }

  function dataRoutes(routes: HomeSelection[], mode: RecommendationMode) {
    const isolated = new Set(homeFamilyStats.isolatedBindings?.map(row => String(row.clusterId)));
    return selectDataRecommendations(routes.filter(route =>
      !route.team.publishedRosterNeedsReview && !isolated.has(route.familyId)), mode);
  }

  const currentHomeEvidence = currentRecommendationEvidence(homeFamilyStats, season.id, patch, recommendations?.reviewedRollingPatch);
  const currentHomeSnapshot = currentHomeEvidence ? homeFamilyStats : undefined;
  // Choose the batch independently of a visitor's search or filters.
  const currentHomeCandidates = recommended || showingTrends
    ? homeRouteCandidates(currentHomeSnapshot, homeEntries, true) : [];
  const requestedMode = ownerEditor.enabled && !workspace || showingTrends ? "auto" : preference;
  const canRankHome = currentHomeEvidence && !launchTransition;
  const automatic = canRankHome ? dataRoutes(currentHomeCandidates, requestedMode) : undefined;
  const dataMode = automatic?.length ? requestedMode : undefined;
  const currentHomeRoutes: HomeSelection[] = automatic && dataMode && dataMode !== "auto" ? automatic
    : recommended || showingTrends
      ? selectHomeRoutes(currentHomeCandidates, currentHomeSnapshot, homeEntries, true, rules, automatic) : [];
  const currentHomeReady = currentHomeEvidence || currentHomeRoutes.some(route => route.group !== "featured");
  const recommendationSnapshot = currentHomeReady ? (currentHomeEvidence ? homeFamilyStats : undefined)
    : previousDeadline !== undefined ? previousFamilyStats : undefined;
  const filteredHome = Boolean(cost || style);
  const filteredHomeEntries = recommended && !equipmentQuery && filteredHome ? candidatesFor(homeEntries) : homeEntries;
  const homeCandidates = !equipmentQuery && recommended
    ? currentHomeReady && !filteredHome ? currentHomeCandidates
      : homeRouteCandidates(recommendationSnapshot, filteredHomeEntries, currentHomeReady)
    : [];
  const homeSelections: HomeSelection[] = homeCandidates === currentHomeCandidates ? currentHomeRoutes
    : !recommended || equipmentQuery ? []
    : dataMode && dataMode !== "auto" ? dataRoutes(homeCandidates, dataMode)
    : selectHomeRoutes(homeCandidates, recommendationSnapshot, filteredHomeEntries, currentHomeReady, rules,
      canRankHome ? dataRoutes(homeCandidates, "auto") : undefined);
  function cardTitle(entry: HomeEntry, team: Team, name: string) {
    const custom = ownerHome?.cardTitles?.[team.id];
    return custom || guideTitleWithoutPlaystyle(displayGuideName(authoredDirectoryRoute(entry.section, team.id)?.directoryTitle ?? name), entry.playstyle);
  }
  function projectPlacements(rows: NonNullable<HomeFields["recommendations"]>): RecommendationSlot[] {
    const source = ownerHome?.recommendations ? baseRecommendations : publishedRecommendations;
    const unchanged = !workspace && JSON.stringify(rows) === JSON.stringify(ownerEditor.published?.recommendations ?? []);
    const batch = unchanged ? publishedRecommendations : patch && applyOwnerHomeRecommendations(source, rows, patch);
    const draftRules = recommendationRules(batch, unchanged ? ownerHome?.recommendations : rows);
    const routes = homeRouteCandidates(currentHomeSnapshot, homeEntries, true, draftRules);
    const projected = selectHomeRoutes(routes, currentHomeSnapshot, homeEntries, true, draftRules,
      canRankHome ? dataRoutes(routes, "auto") : undefined);
    const hasCurrentRegular = currentHomeEvidence || projected.some(route => route.group !== "featured");
    const visible = !hasCurrentRegular && previousDeadline !== undefined
      ? selectRecommendationRoutes(homeRouteCandidates(previousFamilyStats, homeEntries, false, draftRules)) : projected;
    return visible.map(({ entry, team, group, rating, decision }) => ({
      sectionId: entry.section.id, teamId: team.id, group, tier: decision?.tier, title: cardTitle(entry, team, rating.name),
    }));
  }
  function reorderHome(from: string, to: string | undefined, targetGroup?: RecommendationGroup, after?: boolean) {
    if (!ownerEditor.working) return;
    const rows = ownerEditor.working.recommendations ?? [];
    const slots = projectPlacements(rows);
    const sectionId = slots.find(slot => slot.teamId === from)?.sectionId;
    const entry = homeEntries.find(option => option.section.id === sectionId);
    if (!entry || (targetGroup && !recommendationGroupAllowsGuide(targetGroup, entry.section.category === heroAugmentCategory))) return;
    const siblings = entry.teams.flatMap(team => {
      const group = homeRouteContext(entry, team, true)?.group;
      return group ? [{ teamId: team.id, group }] : [];
    });
    const moved = reorderRecommendation(rows, slots, from, to, siblings, targetGroup, after);
    if (moved === rows || !projectPlacements(moved).some(slot => slot.teamId === from && (!targetGroup || slot.group === targetGroup))) return false;
    ownerEditor.change({ recommendations: moved });
    return true;
  }
  const dataOrder = new Map(automatic?.map((route, index) => [route.team.id, index]));
  const recommendationCards: RecommendationCard[] = homeSelections.map(({ entry, exact, team, group, rating, strategy, decision, upgradeTeam, familyId, systemCore, dataTier }) => {
    const { section, data } = entry;
    const directoryRoute = authoredDirectoryRoute(section, team.id);
    const mergedAnchor = directoryRoute && entry.teams.find(board => board.id === directoryRoute.teamId && board.id !== team.id);
    const sharedCore = dataTier || systemCore === "approved" ? undefined : rating.mean === undefined
      ? guideDirectoryCorePlacements(section, entry.teams, familyStats, recommendations?.reviewedRollingPatch).get(team.id)
      : mergedAnchor && currentHomeEvidence && guideCorePlacement(section, [mergedAnchor], mergedAnchor.id, { boundOnly: true });
    const shownRating = sharedCore && sharedCore.mean !== undefined ? {
      ...rating, ...sharedCore, mean: sharedCore.mean,
      date: sharedCore.date, sampleNote: sharedCore.sampleNote, sampleScope: [sharedCore.patch, sharedCore.sampleScope].filter(Boolean).join(" · "),
    } : rating;
    const notes = readingNotes(section, team, data);
    const advice = decision?.status === "recommended" || decision?.status === "conditional" ? decision.note.trim() : "";
    const roles = notes.roles;
    const roster = guideRoster(team, data, roles);
    const lineup: RecommendationCard["avatars"] = roster.map(({ unit, role }) => ({
      unit, role: role === "主输出" || role === "主C" ? "主C" : role === "主坦" ? "主坦" : undefined,
    }));
    const population = boardLevel(section, team);
    const oceanGraves = section.id === GUIDE_SECTION_IDS.oceanGraves;
    const preferred = recommendationSecondaryCarries.get(section.id);
    const usePreferred = Boolean(preferred && (!oceanGraves || team.id === preferred.boardId ||
      entry.rows.some(row => row.boards.some(board => board.id === team.id) && row.boards.some(board => board.id === preferred.boardId))));
    const currentSecondary = roster.find(({ unit, role }) => usePreferred && preferred ? unit.id === preferred.unitId : role === "副C")?.unit;
    const laterBoard = usePreferred && preferred && !currentSecondary ? entry.teams.find(board =>
      board.id === preferred.boardId && board.pieces.some(piece => piece.unitId === preferred.unitId)) : undefined;
    const secondaryUnit = currentSecondary ?? (laterBoard ? data.units.find(unit => unit.id === preferred?.unitId) : undefined);
    const laterPopulation = laterBoard && boardLevel(section, laterBoard);
    const secondary: RecommendationCard["avatars"][number] | undefined = secondaryUnit && {
      unit: secondaryUnit,
      role: "副C",
      context: laterBoard && {
        label: laterPopulation && laterPopulation > population ? laterPopulation + "人口" : "变阵",
        title: guideBoardName(laterBoard),
      },
    };
    const sampledCarry = lineup.find(({ unit }) => unit.id === rating.carryId);
    const carry = lineup.find(({ role }) => role === "主C") ?? (sampledCarry && { ...sampledCarry, role: "主C" as const });
    const tank = lineup.find(({ role }) => role === "主坦");
    const ordered = [carry, tank, secondary, ...lineup].filter(avatar => avatar !== undefined);
    const avatars = ordered.filter(({ unit }, index) =>
      ordered.findIndex(entry => entry.unit.id === unit.id) === index
    ).slice(0, 3);
    const guide = guideRoute(section, entry.teams, team);
    const route = guide?.phases ?? [];
    const stages = new Map<string, { team: Team; label: string }>();
    for (const phase of route) {
      const board = phase.team;
      if (!board || board.id === team.id || boardLevel(section, board) >= population || stages.has(board.id)) continue;
      if (!canShowBoard(section, board)) continue;
      if ((needle || cost) && !entry.matches?.some(match => match.board.id === board.id)) continue;
      stages.set(board.id, { team: board, label: phase.label });
    }
    const upgradeChoice = upgradeTeam && guide?.choices?.find(choice => choice.team?.id === upgradeTeam.id);
    if (upgradeChoice?.team) stages.set(upgradeChoice.team.id, { team: upgradeChoice.team, label: upgradeChoice.label });
    for (const alternative of homeCandidates) {
      const board = alternative.team;
      if (alternative.entry.section.id !== section.id || alternative.group !== group ||
          alternative.familyId === familyId || board.id === team.id || stages.has(board.id) ||
          !homeRecommendationEligible(alternative.rating)) continue;
      const secondaryId = readingNotes(section, board, data).roles.find(role => role.label === "副C")?.units[0];
      const secondaryName = secondaryId && data.units.find(unit => unit.id === secondaryId)?.name;
      const name = guideBoardName(board).replace(/^[一二三四五六七八九十\d]+(?:级|人口)\s*·\s*/, "");
      const label = secondaryName && !name.includes(secondaryName) ? `${name} · ${secondaryName}` : name;
      stages.set(board.id, { team: board, label });
    }
    const conditions = guideEquipmentConditions(section, entry.teams, data, patch?.build, team)?.rows
      .filter(condition => team.conditions || condition.featured || condition.kind === "required");
    const matchesBoard = (copy: { sectionId: string; teamId: string }) => copy.sectionId === section.id && copy.teamId === team.id;
    const selectedCopy = webSelections.has(`${section.id}:${team.id}`) ? cardCopies?.selected.find(matchesBoard) : undefined;
    const copy = recommendationCardCopy(decision, cardCopies?.authored.find(matchesBoard), selectedCopy);
    // Keep the two fields independent when the owner edits or clears just one.
    const fallback = copy.timing === undefined && copy.upgrade === undefined
      ? recommendationGuideAdvice(section, team, route, advice) : undefined;
    const timing = copy.timing ?? fallback?.timing;
    const upgrade = copy.upgrade ?? fallback?.upgrade;
    const manualCopy = !dataMode || dataMode === "auto"
      ? releases.home?.fields.recommendations?.find(matchesBoard) : undefined;
    const autoTier = workspace || manualCopy?.position || manualCopy?.override === "include"
      ? automatic?.find(route => route.team.id === team.id)?.dataTier : undefined;
    const liveTier = dataTier ?? (!decision?.tier && (manualCopy?.position || manualCopy?.override === "include")
      ? autoTier : undefined);
    return {
      // Moving an automatic card changes position only. Keep its live grade unless explicitly overridden.
      group, dataOrder: dataOrder.get(team.id), tier: liveTier ?? decision?.tier, dataMode: liveTier ? dataMode : undefined,
      editorTier: workspace && ownerEditor.editing ? { automatic: autoTier, selected: decision?.tier } : undefined,
      overviewTier: compTiers.find(tier => tier.id === overviewTiers?.[team.id]),
      features: overviewFeatures?.[team.id],
      rise: !systemCore && shownRating === rating ? overviewFamilies?.[familyId]?.rise : undefined,
      rating: shownRating, team, isHeroAugment: section.category === heroAugmentCategory,
      title: cardTitle(entry, team, rating.name),
      sourceLabel: workspace && ownerEditor.editing && (!dataMode || dataMode === "auto")
        ? manualCopy?.override || manualCopy?.tier ? "站主编排" : manualCopy || ownerHome?.cardTitles?.[team.id] ? "自动 · 已改文案" : "自动推荐"
        : undefined,
      coreMean: systemCore || shownRating !== rating, avatars, opening: displayOpening(advice),
      timing: manualCopy?.timing ?? (team.pilotApplied?.opening ? guideActionSummary(team.pilotApplied.opening, 60) : timing && displayOpening(timing)),
      upgrade: manualCopy?.upgrade ?? (team.pilotApplied?.rhythm ? guideActionSummary(team.pilotApplied.rhythm, 60) : upgrade && displayTraitNames(upgrade)),
      entryTeamId: group !== "featured" && !oceanGraves && !webSelections.has(`${section.id}:${team.id}`) && (!needle || exact?.namedFamily)
        ? rerollEntryTeamId(section, mergedAnchor?.id ?? team.id) : undefined,
      stages: [...stages.values()],
      conditions,
      strategy,
      hit: exact?.unitLabel ?? exact?.context,
    };
  });
  function conditionLink(sectionId: string, boardId: string, cardId: string) {
    return guideLink(sectionId, boardId, homeGuideReturn(home, cardId, boardId)) + "#" + guideConditionsAnchor;
  }
  const tierSelection = filterRecommendationTier(recommendationCards, recommended ? ratingFilter : undefined, hasFilter);
  const { buckets, value: activeRating } = tierSelection;
  const displayedCount = recommended ? tierSelection.visible.length : statsRows.length + coreStatsRows.length + directory.cards.length + directory.cold.length;
  const crossTab = !latest && needle && !displayedCount && !equipmentQuery
    ? candidatesFor(library[isHeroList ? "regular" : "hero-augments"], conditions, false)
      .sort((a,b) => b.rank - a.rank).slice(0, 8)
    : [];
  const hasGuideMatches = displayedCount > 0 || crossTab.length > 0;
  // Keep equipment evidence, but leave other reference results to global search when we already have guides.
  const lookupGroups = !latest && lookup.phase === "ready" && lookupNeeded && !selectedGear &&
    (!hasGuideMatches || equipmentQuery || wearerSearch) ? lookup.result.groups.filter(group =>
      equipmentQuery ? group.kind === "gear" : group.kind !== "guides" || (!hasFilter && !hasGuideMatches)) : [];
  const showLookup = Boolean(lookupGroups.length || selectedGear);
  const searching = !latest && lookupNeeded && !hasGuideMatches && lookup.phase === "loading";

  const inlineLookupPending = Boolean(
    lookupTerm && lookupNeeded &&
    (lookup.phase === "loading" ||
      (lookup.phase === "ready" && (lookup.refreshing || lookup.result.query !== lookupTerm))),
  );
  const inlineLookupErrored = Boolean(
    lookupTerm && lookupNeeded && (lookup.phase === "error" ||
      (lookup.phase === "ready" && !lookup.refreshing && lookup.result.unavailable)),
  );
  const inlineHasResults = hasGuideMatches || showLookup;
  const inlineGroup = hasGuideMatches ? "guides" : selectedGear ? "gear" : lookupGroups[0]?.kind;

  useEffect(() => {
    if (showingTrends || !needle) {
      if (!needle) lastInlineSearchKey.current = null;
      return;
    }
    if (homeComposing || homeComposingRef.current || searching || inlineLookupPending) return;
    if (restoredInlineQuery.current === needle) {
      lastInlineSearchKey.current = `${view}\0${needle}\0${scope}\0${exclude ?? ""}`;
      return;
    }
    const queryKey = `${view}\0${needle}\0${scope}\0${exclude ?? ""}`;
    if (lastInlineSearchKey.current === queryKey) return;
    const timer = window.setTimeout(() => {
      if (homeComposingRef.current || lastInlineSearchKey.current === queryKey) return;
      lastInlineSearchKey.current = queryKey;
      trackSearchResults(queryIssue ? "invalid" : inlineLookupErrored ? (inlineHasResults ? "partial" : "unavailable") :
        inlineHasResults ? "has_results" : "no_results", "home_inline", inlineGroup);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [showingTrends, needle, homeComposing, searching, inlineLookupPending, inlineLookupErrored, inlineHasResults, inlineGroup, queryIssue, view, scope, exclude]);
  const relaxed = !queryIssue && !hasGuideMatches && conditions.length>1 ? conditions.flatMap((term,i)=>{
    const rest=conditions.filter((_,j)=>j!==i);
    const count = candidatesFor(availableFacets,rest).filter(entry => !latest || latestGuideActivity(entry.section, entry.teams)).length;
    return count ? [{term,rest,count}] : [];
  }) : [];
  const archiveLink = <a className="text-link" href={homeLink("regular", nextSelections("regular"), "category")}
    onClick={event => changeView(event, "regular", "category")}>查看全部攻略</a>;
  const emptyState = inlineLookupErrored ? null : queryIssue ? <p className="empty-inline" role="status">{queryIssue}</p> :
    <div className="empty-inline quick-condition-empty home-guide-empty"><p role="status">{needle || hasFilter
    ? recommended ? "没有匹配的本版推荐" : ranked ? "当前条件下没有可对照的体系战绩" : "没有匹配的阵容"
    : ranked ? "暂无可对照的体系战绩" : "暂无已发布阵容"}</p>
    {relaxed.map(({ term, rest, count }) => <button key={term} type="button" onClick={() => {
      const next = rest.join(" + ");
      setUndoQuery({ previous: needle, next });
      changeQuery(next);
    }}>去掉「{term}」可看 {count} 套</button>)}
    {needle && !relaxed.length && <>
      {!selectedGear && <button type="button" onClick={() => {
        searchInput.current?.focus();
        searchInput.current?.select();
      }}>修改搜索</button>}
      <a className="text-link" href="/?sort=category">查全部攻略</a>
      <a className="text-link" href={"/heroes?" + new URLSearchParams({ q: needle })}>看相关资料</a>
    </>}
    {hasFilter && <button type="button" onClick={clearHomeFilters}>清除筛选</button>}
    {recommended && archiveLink}
  </div>;

  const editRecommendation = canEditCopy
    ? (sectionId: string, teamId: string) => ownerEditor.open("recommendations", sectionId + ":" + teamId)
    : undefined;
  const copyFormActions = {
    busy: ownerEditor.busy, disabled: ownerEditor.conflict, unsaved: ownerEditor.unsaved,
    onClose: () => setInlineCopy(undefined), onSave: () => void ownerEditor.persist(false),
  };
  function setGuideCardNote(teamId: string, value: string | undefined) {
    const notes = { ...ownerEditor.working?.cardNotes };
    if (value === undefined && !Object.hasOwn(notes, teamId)) return;
    if (value === undefined) delete notes[teamId];
    else notes[teamId] = value;
    ownerEditor.change({ cardNotes: notes });
  }
  function setRecommendationCopy(sectionId: string, teamId: string, copy: { timing?: string; upgrade?: string }) {
    const rows = ownerEditor.working?.recommendations ?? [];
    const index = rows.findIndex(row => row.sectionId === sectionId && row.teamId === teamId);
    const next = { ...rows[index], sectionId, teamId, ...copy };
    if (next.timing === undefined) delete next.timing;
    if (next.upgrade === undefined) delete next.upgrade;
    const hasOverrides = Object.keys(next).length > 2;
    const updated = index < 0 ? hasOverrides ? [...rows, next] : rows
      : hasOverrides ? rows.map((row, i) => i === index ? next : row) : rows.filter((_, i) => i !== index);
    if (updated !== rows) ownerEditor.change({ recommendations: updated });
  }

  const renderCards = (group: DirectoryCard<Card>[], groupName: string, eager: boolean) => {
    const CardTitle = groupName ? "h3" : "h2";
    function renderCard(card: DirectoryCard<Card>, index: number, parentTier?: Card["tier"]): React.ReactElement {
      const { section, data, team, teams, matches, augment, siblings, family,
        routeName, clusterId, rows, routes, cardId, tier, context: searchContext, unitLabel, facet, curated, directoryRoutes, newBranch } = card;
      const companion = parentTier !== undefined;
      const Container = companion ? "div" : "article";
      const playstyle = guidePlaystyle(section, team);
      const primary = teams.find(board => board.id === section.ownerPrimaryTeamId) ?? teams[0];
      const kind = team && guideBoardKind(section, team, primary);
      const sameLevelBranch = team && team.id !== primary.id && authoredDirectoryRoute(section, team.id)?.teamId === primary.id &&
        boardLevel(section, team) === boardLevel(section, primary);
      const alternative = team && team.id !== primary.id;
      const { review, familySample, core, approvedCore, rating, shownMean } = cardPerformance(card);
      const shownFamily = familySample && overviewFamilies?.[String(familySample.clusterId)];
      const sampleBoardId = core ? (core.systemSample ? core.conditions?.teamId : undefined) : team?.id;
      const liveTier=team&&liveTiers.get(team.id);
      const shownTier = liveTier??(familySample ? shownFamily?.tier : sampleBoardId ? overviewTiers?.[sampleBoardId] : undefined);
      const showOverviewMarkers = !review && shownMean !== undefined;
      const overviewTier = showOverviewMarkers ? compTiers.find(tier => tier.id === shownTier) : undefined;
      const features = showOverviewMarkers
        ? familySample ? shownFamily?.features : sampleBoardId ? overviewFeatures?.[sampleBoardId] : undefined
        : undefined;
      const coreScope = core ? (placementEvidenceKind(core) === "lineup" ? "名单共现" : "核心") : undefined;
      const settlements = approvedCore && shownMean !== undefined ? guideSettlementLevels(section, teams, core) : [];
      const meanLabel = settlements.length ? "全等级均名" : familySample || features?.length || approvedCore ? "体系均名" : coreScope ? coreScope + "均名" : "均名";
      const ratingSource = familySample ? ["游戏原生体系", familyBuild && `构建 ${familyBuild}`].filter(Boolean).join(" · ")
        : core ? [core.patch, core.sampleScope].filter(Boolean).join(" · ")
        : familyStats.patch + " · 体系样本";
      const formation = rating && !familySample && !core && team ? formationCoreResult(team, data.id, patch?.build) : undefined;
      const sampleLabel = shownMean === undefined && familySample ? "少量样本"
        : shownMean === undefined && coreScope ? coreScope + "样本" : formation && "跨人口样本";
      const tone = familySample ? systemMeanTone(shownMean)
        : shownMean === undefined ? "limited" : shownMean < 4.5 ? "strong" : shownMean > 4.5 ? "weak" : "middle";
      const useGuideEntry = team && !newBranch && (!needle || matches.some(match => match.board.id === team.id && match.namedFamily));
      const link = guideLink(section, (useGuideEntry ? rerollEntryTeamId(section, team.id) : undefined) ?? team?.id,
        homeGuideReturn(home, cardId, team?.id));
      const notes = team && readingNotes(section, team, data);
      const roles = notes?.roles ?? [];
      const decision = !needle && team ? decisions.get(`${section.id}:${team.id}`) : undefined;
      const entryNote = decision && (decision.status === "recommended" || decision.status === "conditional" ||
        (formation && decision.status === "avoid")) ? decision.note : undefined;
      const fixedOpening = team && fixedRecommendations.get(team.id)?.note;
      const intro = displayOpening(searchContext ?? entryNote ?? fixedOpening ?? notes?.opening ?? "");
      const guideName = guideTitleWithoutPlaystyle(section.title, playstyle);
      const [sourceIntro, compactIntro] = shortOpenings[guideName] ?? [];
      const title = guideTitleWithoutPlaystyle(routeName ?? (team ? boardTitle(section, team) : section.title), playstyle);
      const originalOpening = (searchContext && conditions.some(term => openingCondition(term))) || (entryNote && !searchContext) ? intro
        : !searchContext && !alternative && intro.trim() === sourceIntro ? compactIntro : homeOpening(intro, title, augment);
      const landingId=team&&useGuideEntry?rerollEntryTeamId(section,team.id):undefined;
      const cardNote = view === "regular" && team ? (landingId?cardNotes?.[landingId]:undefined)??cardNotes?.[team.id] : undefined;
      const opening = cardNote ?? originalOpening;
      const stage = section.reroll?.stages.find(entry => entry.teamId === team?.id);
      const chaseTargets = team ? guideRerollTargets(section.id, team.id, stage?.parentTeamId) : [];
      const namedRoute = routes?.length && matches.some(match => match.board.id === team?.id && match.namedFamily);
      const hasRoutes = routes && routes.length > 1;
      const landingBoard = routes?.find(board => board.id === section.reroll?.entryTeamId);
      const population = team && boardLevel(section, team);
      const titleShowsPopulation = needle && alternative &&
        [...title.normalize("NFKC").matchAll(/[\d一二两三四五六七八九十]+\s*(?:人口|级)/g)].some(([label]) => {
          const filter = homeGuideFilter(label, data);
          return filter?.kind === "population" && filter.value === population;
        });
      const phase = needle && population !== undefined && !namedRoute && !hasRoutes && !titleShowsPopulation ? population + " 人口" : "";
      const phaseNote = needle && team && !namedRoute && !(hasRoutes && unitLabel)
        ? searchPhaseNote(team, intro, notes?.stage ?? "")?.replace(/^八人口备选[。．]?\s*/, "") : undefined;
      const searchDetails = [unitLabel, phase, cardNote !== undefined && searchContext && opening !== originalOpening && originalOpening,
        phaseNote && !opening.includes(phaseNote) && (cardNote === undefined || !originalOpening.includes(phaseNote)) ? phaseNote : ""].filter(Boolean).join(" · ");
      const gearMatches = team && !unitLabel ? matchingGear(team, data, needle, itemAliases) : [];
      const titleId = "guide-title-" + cardId;
      const ratingId = "guide-placement-" + cardId;
      const reviewId = "guide-review-" + cardId;
      const rosterId = companion ? undefined : "guide-roster-" + cardId;
      const strategy = team && guideStrategyLabel(section, team, data, primary);
      const heroCondition = augment && curated?.rows.find(row => row.id === augment.id);
      const conditionId = heroCondition ? `${titleId}-condition` : undefined;
      const branchId = newBranch ? `${titleId}-new-branch` : undefined;
      const detailsIds = [rating?.games ? ratingId : "", review ? reviewId : "", conditionId, branchId, team ? rosterId : ""].filter(Boolean).join(" ") || undefined;
      const repeatedFormation = !needle && !alternative && repeatsFormationLabel(playstyle, strategy);
      const rollStyle = !augment && strategy && /^[1-5](?:\/[1-5])?费慢搜$/.test(strategy) ? strategy : undefined;
      const styleTag = playstyle ?? rollStyle;
      const strategyDetail = strategy && (!styleTag || guideStyleKey(strategy) !== guideStyleKey(styleTag)) ? strategy : undefined;
      const description = augment ? [augment.round, augment.label || augment.name, strategyDetail].filter(Boolean).join(" · ")
        : alternative && team?.id !== family?.lead.team.id && kind && !title.includes(kind)
          ? [sameLevelBranch ? "变阵" : kind, strategyDetail].filter(Boolean).join(" · ") : repeatedFormation ? "" : strategyDetail ?? (styleTag ? "" : facet.style);
      const variants = [...new Map([{ section, teams, matches, rows }, ...siblings].flatMap(entry => {
        const options = directoryRoutes.length && entry.section.id === section.id ? []
          : needle ? entry.matches.filter(match => match.kind !== "guide").map(match => match.board) : entry.teams;
        return options.filter(option => {
          if (option.id === team?.id || routes?.some(board => board.id === option.id) || (!needle && guideBoardKind(entry.section, option, entry.teams[0]) === "过渡")) return false;
          const owners = hasCurrentStats && !isHeroList ? entry.rows.filter(row => row.boards.some(board => board.id === option.id)) : [];
          return owners.length ? owners.some(row => row.stat.clusterId === clusterId) : cardId === section.id;
        })
          .map(option => [option.id, { option, origin: entry.section, original: entry.teams[0] }] as const);
      })).values()];
      const variantLinks = variants.length > 0 && <ul className="guide-variant-links" aria-label="阵容方案">{variants.map(({ option, origin, original }) => {
        const kind = guideBoardKind(origin, option, original);
        const name = origin.id !== section.id ? boardTitle(origin, option) : guideBoardName(option);
        const label = kind;
        const variantReview = reviewFor(origin.id, option.id);
        return <li key={option.id}><a href={guideLink(origin, option.id, homeGuideReturn(home, cardId, option.id))} data-home-board={option.id}>
          {!name.includes(label) && <span className="guide-variant-kind">{label}</span>}
          <span>{name}</span>
          {variantReview && <span className="guide-review-badge" title={variantReview.note}>待复核</span>}
        </a></li>;
      })}</ul>;
      const conditionBoard = (curated?.guideWide ? team?.id : undefined) ?? curated?.board?.id;
      const cardConditions = curated && (team?.id === conditionBoard || routes?.some(board => board.id === conditionBoard))
        ? curated.rows.filter(row => row.featured || row.recipient) : [];
      const conditionHeading = curated?.guideWide || cardConditions.some(row => row.recipient) ? "定阵条件" : "顶级条件";
      const ownerEntry = showTiers && team && canEditCopy ? "guide:" + team.id : undefined;
      const editingCard = !!ownerEntry && inlineCopy === ownerEntry && !ownerEditor.active;
      if (compact && team) return <CompactGuideRow key={cardId} cardId={cardId} view={layout} change={setLayout}
        section={section} data={data} title={title} style={styleTag ?? strategyDetail} team={team} teams={teams}
        home={home} link={link} opening={opening} condition={heroCondition?.name ?? cardConditions.map(guideConditionName).join(" · ")}
        anchor={latest && index === latestDefaultLimit ? nextLatestCard : undefined}
        tone={tone} description={[meanLabel, ratingSource].filter(Boolean).join(" · ")}
        mean={shownMean === undefined ? undefined : overviewTier || familySample || core
          ? overviewMeanLabel({ mean: shownMean }) : formatRecommendationMean(shownMean)}
        topFourRate={rating?.topFourRate} winRate={rating?.winRate} games={rating?.games}
        badges={<>{review && <small title={review.note}>待复核</small>}
          {showOverviewMarkers && !team.publishedRosterNeedsReview && shownFamily?.rise && <TrendBadge rise={shownFamily.rise} />}
          <GuideFeatureBadges features={features} /></>} />;
      return <Container key={cardId} className={companion ? "guide-companion" : "guide-result"} id={"guide-card-" + cardId}
        data-owner-editing={!!ownerEntry || undefined}
        data-owner-selected={editingCard || undefined}>
        <a className={companion ? "guide-companion-link" : "guide-result-main"} href={link} data-home-board={team?.id} aria-labelledby={titleId} aria-describedby={detailsIds}
          ref={latest && index === latestDefaultLimit ? nextLatestCard : undefined}>
          <div className="guide-title-row">
            <div className="guide-card-heading">
              <CardTitle className="guide-result-title" id={titleId}>{title}</CardTitle>
              {!companion && styleTag && <span className="guide-playstyle-tag" title="打法">{styleTag}</span>}
              {companion && tier !== parentTier && !review && !needle && <span className="guide-playstyle-tag">{tierLabels[tier]}</span>}
              {overviewTier && <span className="guide-playstyle-tag" data-overview-tier={overviewTier.id}>{overviewTier.label}</span>}
              {showOverviewMarkers && !team?.publishedRosterNeedsReview && shownFamily?.rise && <TrendBadge rise={shownFamily.rise} />}
              {review && <span className="guide-review-badge" id={reviewId} title={review.note}>待复核</span>}
              {!review && needle && !latest && !isHeroList && tier !== "recommended" && <span className="guide-playstyle-tag">{tierLabels[tier]}</span>}
            </div>
            {rating && <span id={ratingId} className={"guide-placement " + tone} data-featured={!!features?.length || undefined}
              title={[ratingSource, shownMean !== undefined && rating.topFourRate != null && ("前四 " + (100 * rating.topFourRate).toFixed(1) + "%"),
                shownMean !== undefined && rating.winRate != null && ("吃鸡 " + (100 * rating.winRate).toFixed(1) + "%")].filter(Boolean).join(" · ")}>
              {shownMean !== undefined && <span><span>{meanLabel}</span> <strong>
                {overviewTier || familySample || core ? overviewMeanLabel({ mean: shownMean }) : formatRecommendationMean(shownMean)}
              </strong></span>}
              <GuideFeatureBadges features={features} />
              {!!features?.length && rating.winRate != null &&
                <span className="home-patch-win-rate">夺冠率 <b>{(100 * rating.winRate).toFixed(1)}%</b></span>}
              <small>{formatGameCount(rating.games)} 场{sampleLabel && " · " + sampleLabel}</small>
            </span>}
          </div>
          {settlements.length > 0 && <small className="guide-result-meta">
            结算均名　{settlements.map(row => row.level + " 级 " + row.mean.toFixed(2)).join("　·　")}
          </small>}
          {newBranch && <small id={branchId} className="guide-result-meta guide-new-branch"><span className="guide-variant-kind">新变阵</span> {newBranch}</small>}
          {!companion && description && (!newBranch || heroCondition) && <small className="guide-result-meta" id={conditionId}>
            {heroCondition && augment ? <span className="guide-hero-condition">
              <GuideConditionIcon condition={heroCondition} size={22} />
              <strong className="guide-hero-condition-name">{heroCondition.name}</strong>
              <span className="guide-hero-condition-round">{augment.round}</span>
              {strategyDetail && <span>{strategyDetail}</span>}
            </span> : description}
          </small>}
          {formation && <small className="guide-result-meta">
            {formation.label} <b>{formation.mean.toFixed(2)}</b> · {formatGameCount(formation.games)} 场
          </small>}
          {gearMatches.length > 0 && <small className="guide-result-meta">带 {gearMatches.map(item => item.name).join("、")}</small>}
          {!companion && !editingCard && opening && <p>{opening}</p>}
          {needle && searchDetails && <small className="guide-result-meta">{displayTraitNames(searchDetails)}</small>}
          {rosterId && team && <Suspense fallback={null}><GuideCardBoard team={team} data={data} roles={roles} chaseTargets={chaseTargets}
            eager={eager && index === 0} rosterId={rosterId} /></Suspense>}
        </a>
        {ownerEntry && !editingCard && <div className="owner-home-card-action">
          <OwnerInlineEdit label={"编辑" + title + "的卡片文案"} onClick={() => setInlineCopy(ownerEntry)} />
        </div>}
        {editingCard && team && <OwnerCardCopy title={title} {...copyFormActions}
          fields={[{ name: "note", label: "卡片短评", value: opening, onChange: value => setGuideCardNote(team.id, value) }]}
          onRestore={() => setGuideCardNote(team.id, undefined)}
          onManage={editRecommendation && (() => { setInlineCopy(undefined); editRecommendation(section.id, team.id); })} />}
        {cardConditions.length > 0 && conditionBoard && <div className="guide-featured-conditions" aria-label={conditionHeading}>
          <span>{conditionHeading}</span>{cardConditions.map(condition => <a key={condition.id}
            href={conditionLink(section.id, conditionBoard, cardId)} data-home-board={conditionBoard}>
            <GuideConditionIcon condition={condition} size={19} />{guideConditionName(condition)}
          </a>)}
        </div>}
        {routes && routes.length > 1 && <nav className="guide-lineup-routes" aria-label={section.title + "的棋盘"}>
          {routes.map(board => {
            const routeReview = board.id !== team?.id && reviewFor(section.id, board.id);
            const level = boardLevel(section, board);
            let role = guideBoardKind(section, board, primary);
            if (role === "过渡" && authoredDirectoryRoute(section, board.id)?.teamId === primary.id &&
                level === boardLevel(section, primary)) role = "变阵";
            if (landingBoard?.id === board.id) role = "主阵";
            else if (landingBoard && board.id === primary.id && level > boardLevel(section, landingBoard)) role = "上限";
            return <a key={board.id} data-home-board={board.id}
              href={guideLink(section, board.id, homeGuideReturn(home, cardId, board.id))}>
              <span>{level} 级{role}</span>
              {guideBoardName(board).split("·").at(-1)?.trim()}
              {routeReview && <span className="guide-review-badge" title={routeReview.note}>待复核</span>}
            </a>;
          })}
        </nav>}
        {augment && isHeroList ? variantLinks : variantLinks &&
          <details className="guide-family-fold" data-home-fold={"family-" + cardId} key={"variants-" + query}>
            <summary>变阵（{variants.length}）</summary>
            {variantLinks}
          </details>}
        {card.otherRoutes?.map((route, i) => renderCard(route, i, tier))}
      </Container>;
    }
    if (compact) return <div className="compact-guide-list">
      <CompactHeader />
      {group.flatMap((card, i) => [renderCard(card, i), ...(card.otherRoutes ?? []).map((route, j) => renderCard(route, j, card.tier))])}
    </div>;
    return <div className="guide-list reader-list">{group.map((card, i) => renderCard(card, i))}</div>;
  };

  const filterChips = [
    ...(styleKey ? [{ id: "style", text: styles.get(styleKey) ?? style, remove: () => choose({ style: "" }) }] : []),
    ...(activeRating ? [{ id: "rating", text: activeRating + " 档", remove: () => setRatingFilter(undefined) }] : []),
    ...(category ? [{ id: "category", text: category, remove: () => choose({ category: "" }) }] : []),
    ...(!showTiers && cost ? [{ id: "cost", text: cost + " 费主C", remove: () => choose({ cost: 0 }) }] : []),
  ];
  const canClearFilters = hasGuideMatches && [category, styleKey, cost, activeRating].filter(Boolean).length > 1;
  function clearHomeFilters() {
    setRatingFilter(undefined);
    choose(emptyFilters);
  }
  const closeFilters = () => {
    setFiltersOpen(false);
    filterPanel.current?.querySelector("summary")?.focus();
  };

  const canPickGuide = !!needle && hasGuideMatches && !queryIssue && !selectedGear && !homeComposing && !ownerEditor.enabled;
  function clearGuideSelection() {
    keyboardGuide.current?.removeAttribute("data-home-selected");
    keyboardGuide.current = null;
    if (guideAnnouncement.current) guideAnnouncement.current.textContent = "";
  }
  useLayoutEffect(clearGuideSelection, [home, canPickGuide]);

  function handleGuideKey(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!canPickGuide || event.defaultPrevented || homeComposingRef.current || event.nativeEvent.isComposing ||
        event.nativeEvent.keyCode === 229 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        event.currentTarget.value !== query) return;
    if (event.key === "Escape" && keyboardGuide.current) {
      event.preventDefault();
      clearGuideSelection();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Enter") return;

    // Use the rendered order, including cross-tab matches but not secondary links inside a card.
    const links = Array.from(libraryRoot.current?.querySelectorAll<HTMLAnchorElement>(guideResultSelector) ?? [])
      .filter(link => link.getClientRects().length > 0);
    if (!links.length) return;
    event.preventDefault();
    const current = keyboardGuide.current;
    const index = current ? links.indexOf(current) : -1;
    if (event.key === "Enter") {
      if (!event.repeat && (!current || index !== -1)) (current ?? links[0]).click();
      return;
    }
    const next = event.key === "ArrowDown" ? (index + 1) % links.length : index <= 0 ? links.length - 1 : index - 1;
    const link = links[next];
    current?.removeAttribute("data-home-selected");
    keyboardGuide.current = link;
    link.dataset.homeSelected = "true";
    link.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (guideAnnouncement.current) {
      const title = link.querySelector(".guide-result-title, .site-lookup-label strong") ?? link;
      guideAnnouncement.current.textContent = (next + 1) + " / " + links.length + " " + title.textContent;
    }
  }

  function handleLibraryClickCapture(event: MouseEvent<HTMLDivElement>) {
    if (event.defaultPrevented) return;
    const link = event.target instanceof Element ? event.target.closest<HTMLAnchorElement>("a[href]") : null;
    if (!link) return;
    const href = link.getAttribute("href");
    const guideId = extractPublicGuideIdFromHref(href);

    if (needle) {
      if (link.matches(searchResultSelector)) {
        const allLinks = Array.from(libraryRoot.current?.querySelectorAll<HTMLAnchorElement>(searchResultSelector) ?? []);
        const idx = allLinks.indexOf(link);
        const resultType = link.getAttribute("data-search-result-type") || href || "other";
        trackSearchResultOpen({
          resultType,
          positionOneBased: idx >= 0 ? idx + 1 : 1,
          surface: "home_inline",
        });
      }
      if (guideId) rememberGuideEntry(guideId, "site_search");
      return;
    }

    if (guideId) {
      rememberGuideEntry(guideId, recommended ? "home_rec" : "guide_list");
    }
  }

  const introTitle = preview?.introTitle ?? ownerHome?.introTitle;
  const introText = preview?.intro ?? ownerHome?.intro;
  const intro = (introTitle || introText || ownerEditor.editing && !workspace) && <section className="owner-home-intro" aria-label="首页介绍">
    <div className="owner-page-anchor" data-owner-selected={ownerEditor.active?.kind === "intro" || undefined}>
      <h2>{introTitle || "首页介绍"}</h2>
      {ownerEditor.editing && <OwnerInlineEdit label="编辑首页介绍" onClick={() => ownerEditor.open("intro")} />}
    </div>
    {introText && <p>{introText}</p>}
  </section>;
  const homeOrder = preview?.blocks ?? ownerHome?.blocks ?? homeContentBlocks;
  const editingRecommendations = ownerEditor.active?.kind === "recommendations" || ownerEditor.active?.kind === "addRecommendation";
  const needsBoardNames = editingRecommendations || ownerEditor.active?.kind === "review" || ownerEditor.active?.kind === "compare";
  const sourceBatch = ownerHome?.recommendations ? baseRecommendations : publishedRecommendations;
  const timings = new Map(needsBoardNames && sourceBatch?.build === patch?.build
    ? sourceBatch?.entries.map(row => [row.teamId, row.timing] as const) : []);
  const recommendedBoards = needsBoardNames
    ? new Set(projectPlacements(ownerEditor.working?.recommendations ?? ownerHome?.recommendations ?? []).map(slot => slot.teamId))
    : undefined;
  const recommendationChoices = needsBoardNames ? homeEntries.flatMap(entry => entry.teams.flatMap(team => {
    const route = team.pieces.length ? homeRouteContext(entry, team, true) : undefined;
    const boardTitle = guideBoardName(team);
    const title = guideTitleWithoutPlaystyle(displayGuideName(entry.section.title), entry.playstyle);
    const roster = new Set(team.pieces.map(piece => piece.unitId));
    return route ? [{
      sectionId: entry.section.id, teamId: team.id, title, boardTitle, group: route.group, defaultGroup: route.defaultGroup,
      inheritedTiming: timings.get(team.id) ?? cardCopies?.authored.find(copy => copy.sectionId === entry.section.id && copy.teamId === team.id)?.timing,
      currentlyRecommended: recommendedBoards?.has(team.id),
      automaticTier: workspace ? automatic?.find(r => r.entry.section.id === entry.section.id && r.team.id === team.id)?.dataTier : undefined,
      tier: decisions.get(`${entry.section.id}:${team.id}`)?.tier,
      names: [entry.section.title, title, boardTitle,
        ...entry.data.units.filter(unit => roster.has(unit.id)).flatMap(unitSearchNames),
        ...guideBoardSearchAliases(entry.section.id, team.id), ...(team === entry.teams[0] ? entry.section.searchAliases ?? [] : []), ...entry.rows.filter(row => row.boards.some(board => board.id === team.id))
        .flatMap(row => [row.stat.name, ...(row.stat.aliases ?? [])])].map(guideSearchKey),
    }] : [];
  })) : [];
  const cohortLabel = homeCohortLabel(patch);
  const moveTier = canEditCopy && !ownerEditor.busy && overview
    ? (teamId: string, group: TierPlacementGroup, index: number) => ownerEditor.change({
      tierPlacements: moveOverviewComp(overview.comps, overview.unranked ?? [], tierPlacements, teamId, group, index),
    }) : undefined;
  const tierEntry = ownerEditor.active?.kind === "tierCondition" ? ownerEditor.active.entry : undefined;
  const tierNames = overview && ownerEditor.active
    ? Object.fromEntries([...overview.comps, ...overview.unranked ?? []].flatMap(comp =>
      [...overviewPlacementKeys(comp), comp.teamId].map(id => [id, comp.name]))) : undefined;
  let tierMove: TierMove | undefined;
  if (overview && tierEntry && moveTier) {
    const { comps, unranked } = placeOverviewComps(overview.comps, overview.unranked, tierPlacements);
    const shown = [...comps, ...unranked];
    const comp = shown.find(entry => entry.teamId === tierEntry);
    if (comp) {
      const others = shown.filter(entry => entry !== comp);
      const sizes = Object.fromEntries(tierPlacementGroups.map(group => [group, others.filter(entry => entry.tier === group).length])) as TierMove["sizes"];
      tierMove = {
        group: comp.tier, position: shown.filter(entry => entry.tier === comp.tier).indexOf(comp) + 1, sizes,
        moved: !!overviewPlacement(comp, tierPlacements), move: (group, index) => moveTier(tierEntry, group, index),
        reset: () => ownerEditor.change({ tierPlacements: resetOverviewPlacement(comp, tierPlacements) }),
      };
    }
  }
  const styleOptions = <select aria-label="按打法筛选" value={styleKey} onChange={event => choose({ style: styles.get(event.target.value) ?? "" })}>
    <option value="">全部</option>{Array.from(styles, ([key, tag]) => <option key={key} value={key}>{tag}</option>)}
  </select>;
  const costOptions = !showTiers && costs.length > 0 && <select aria-label="按主C费用筛选" value={cost}
    onChange={event => choose({ cost: Number(event.target.value) })}>
    <option value={0}>全部</option>{costs.map(gold => <option key={gold} value={gold}>{gold} 费</option>)}
  </select>;
  const showRankedSummary = showTiers && ranked && (statsRows.length > 0 || coreStatsRows.length > 0);
  return <div ref={libraryRoot} className="home-guide-library" data-archive={activeTab === "archive" || undefined}
    data-overview={showingOverview || undefined} onClickCapture={handleLibraryClickCapture}>
    {legacy.available && !workspace ? <div className="owner-home-banner"><HomeGuideBanner patch={patch} /><OwnerEditFlag editor={legacy} /></div>
      : <HomeGuideBanner patch={patch} title={ownerHome?.bannerTitle} action={workspace?.bannerAction} />}
    {workspace ? workspace.renderPanel({choices:recommendationChoices,project:projectPlacements,
      tierConditionName:tierEntry ? tierNames?.[tierEntry] : undefined,tierMove}) : <>
      <OwnerEditBar editor={legacy}
        onAddRecommendation={recommendationTab ? () => ownerEditor.open("addRecommendation") : undefined} />
      <OwnerPageDrawer editor={legacy} kind="home" scope={patch?.label ?? "首页"} choices={recommendationChoices}
        project={projectPlacements} onPlaced={showPlacement} tierItems={season.items}
        tierConditionName={tierEntry ? tierNames?.[tierEntry] : undefined} tierMove={tierMove} tierNames={tierNames} />
    </>}
    {fromItem && <a className="text-link guide-gear-return" href={fromItem}>返回装备图鉴</a>}
    <div className="home-browse-controls">
      <div className="guide-order-row">
        <nav className="guide-library-tabs home-patch-tabs" aria-label="阵容分栏">
          {homeTabs.map(tab => {
            const target = isHomeOverview(tab.id) ? tab.id : tab.id === "archive" && isHeroList ? view : "regular";
            const targetSort = tab.id === "archive" ? activeTab === "archive" ? sort : "category" : "recommended";
            const preload = target === "comp-trends" ? warmTrends : undefined;
            return <a key={tab.id} href={homeLink(target, nextSelections(target), targetSort)}
              aria-current={activeTab === tab.id ? "page" : undefined}
              aria-label={tab.label}
              onPointerEnter={preload} onFocus={preload}
              onClick={event => changeView(event, target, targetSort)}>
                {tab.label}
              </a>;
          })}
        </nav>
      </div>
      {!showingOverview && !gearPlan && <div className="filters guide-filters" data-inline-style={styles.size ? true : undefined}>
        <div className="gear-search-row" data-long-query={!selectedGear && needle.length > 4 || undefined}>
        <div className="guide-search-field" data-equipment={selectedGear ? true : undefined}>
          {!selectedGear && <Search className="home-search-icon" size={16} aria-hidden />}
          {selectedGear && <button className="home-gear-chip" type="button" aria-label={"移除" + selectedGear.name}
            onClick={() => {
              changeQuery(extraGearTerms.trim());
              setExclude(undefined);
              searchInput.current?.focus();
            }}>
            {selectedGear.image && <img src={selectedGear.image} alt="" width={21} height={21} />}
            <span className="home-gear-chip-label">{selectedGear.name}</span><X size={12} aria-hidden />
          </button>}
          <input ref={searchInput} type="search" aria-label="搜索阵容" placeholder={selectedGear ? "再搜棋子、装备" : "阵容、棋子、装备"}
            title="多个条件用 +，如 凯尔主C + 羊刀" maxLength={selectedGear ? Math.max(0, searchQueryLimit - lookupTerm.length - 3) : searchQueryLimit}
            value={selectedGear ? extraGearTerms : query}
            onKeyDown={handleGuideKey} onBlur={clearGuideSelection}
            onCompositionStart={() => { homeComposingRef.current = true; setHomeComposing(true); }}
            onCompositionEnd={() => { homeComposingRef.current = false; setHomeComposing(false); }}
            onChange={event => changeSearchField(event.target.value)} />
          <span className="sr-only" role="status" ref={guideAnnouncement} />
          {query && !selectedGear && <button type="button" className="guide-search-clear" aria-label="清空搜索" onClick={clearQuery}>×</button>}
        </div>
        <a className="gear-pick-open" href={planHref} onClick={startPlan}>
          <Backpack size={16} aria-hidden />{selectedGear?.gear.type === "artifact" ? "神器定阵" : "装备选阵"}
        </a>
        </div>
        {styles.size > 0 && <label className="home-style-select">
          <span aria-hidden>打法</span>
          {styleOptions}
        </label>}
        {recommendationTab && costOptions && <label className="home-style-select home-cost-select">
          <span aria-hidden>主C费用</span>{costOptions}
        </label>}
        {(showTiers || costs.length > 0 || styles.size > 0 || buckets.length > 0) && <details ref={filterPanel} className="guide-extra-filters" open={filtersOpen}>
          <summary onClick={event => { event.preventDefault(); setFiltersOpen(!filtersOpen); }}>
            筛选{filterChips.length > 0 && <span className="guide-filter-number">{filterChips.length}</span>}
          </summary>
          <div className="guide-filter-sheet" role="region" aria-label="筛选阵容">
            {styles.size > 0 && <label className="guide-filter-field home-mobile-filter"><span>打法</span>{styleOptions}</label>}
            {buckets.length > 0 && <label className="guide-filter-field home-mobile-filter"><span>评级</span>
              <select value={activeRating ?? ""} onChange={event => setRatingFilter(buckets.find(bucket => bucket === event.target.value))}>
                <option value="">全部</option>{buckets.map(bucket => <option key={bucket}>{bucket}</option>)}
              </select>
            </label>}
            {showTiers && <label className="guide-filter-field">
              <span>推荐档位</span>
              <select aria-label="按推荐档位筛选" value={category} onChange={event => choose({ category: event.target.value })}>
                <option value="">全部</option>
                {tierOrder.map(value => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>}
            {costOptions && <label className="guide-filter-field"><span>主C费用</span>{costOptions}</label>}
            <footer className="guide-filter-sheet-actions">
              {(activeRating || hasFilter) && <button type="button" onClick={clearHomeFilters}>重置</button>}
              <button type="button" onClick={closeFilters}>收起</button>
            </footer>
          </div>
          <div className="guide-filter-backdrop" onClick={closeFilters} aria-hidden="true" />
        </details>}
        {(hasUnitQuery || filterChips.length > 0 || canClearFilters || (!ranked && needle && displayedCount > 0) ||
          modeSwitch || undoQuery?.next === needle || (!selectedGear && conditions.length>1)) && <div className="guide-filter-chips">
          {modeSwitch && <button className="guide-filter-chip" type="button" title={modeSwitch.mode} onClick={() => changeQuery(modeSwitch.query)}>{modeSwitch.label}</button>}
          {undoQuery?.next === needle && <button className="guide-filter-chip" type="button" onClick={() => {
            changeQuery(undoQuery.previous);
            setUndoQuery(undefined);
          }}>撤销放宽</button>}
          {!selectedGear && conditions.length>1 && <div className="quick-conditions" aria-label="查询条件">{conditions.map(term=><button type="button" key={term} className="guide-filter-chip" aria-label={"移除"+term} onClick={()=>changeQuery(conditions.filter(t=>t!==term).join(" + "))}>{term} <span aria-hidden>×</span></button>)}</div>}
          {hasUnitQuery && <div className="guide-search-scope" role="group" aria-label="棋子检索范围">
            {(["all","carry","unit"] as const).map((option, index) => <button key={option} type="button" aria-pressed={intent.scope === option}
              onClick={() => { setQuery(intent.text); setScope(option); }}>{["全部","主C","含棋子"][index]}</button>)}
          </div>}
          {filterChips.map(chip => <button key={chip.id} type="button" className="guide-filter-chip" aria-label={"移除" + chip.text} onClick={chip.remove}>{chip.text} <span aria-hidden="true">×</span></button>)}
          {!ranked && displayedCount > 0 && <span className="guide-result-count" aria-hidden="true">{displayedCount} 套阵容</span>}
          {canClearFilters && <button type="button" className="guide-filter-clear" onClick={clearHomeFilters}>清除筛选</button>}
          {canPickGuide && <span className="guide-search-keys" aria-hidden="true">↑↓ 选阵　↵ 打开</span>}
        </div>}
      </div>}
    </div>
    {gearPlan ? <GearPlanner season={season} entries={library.regular} heroEntries={library["hero-augments"]}
      value={gearPlan} focus={gearUnit} onChange={(value, unit) => { setGearPlan(value); setGearUnit(unit); }}
      tiers={overviewTiers} canSuggest={(section, team) => canShowBoard(section, team, rules, true)}
      from={home} onClose={() => setGearPlan(undefined)} /> : <>
    {activeTab === "archive" && <div className="home-archive-heading">
      <nav className="home-archive-switch" aria-label="攻略分类">
        <a href={homeLink("regular", nextSelections("regular"), "category")} aria-current={showTiers && !ranked ? "true" : undefined}
          onClick={event => changeView(event, "regular", "category")}>常规阵容</a>
        <a href={homeLink("hero-augments", nextSelections("hero-augments"), "recommended")} aria-current={isHeroList ? "true" : undefined}
          onClick={event => changeView(event, "hero-augments", "recommended")}>英雄强化</a>
        <a href={homeLink("regular", nextSelections("regular"), "latest", latest ? latestLimit : latestDefaultLimit)} aria-current={latest ? "true" : undefined}
          onClick={event => changeView(event, "regular", "latest")}>最新</a>
        {(ranked || !launchTransition || (hasCurrentStats && familyStats.rows.length > 0) || hasCurrentCore) &&
          <a href={homeLink("regular", nextSelections("regular"), "mean")} aria-current={ranked ? "true" : undefined}
            onClick={event => changeView(event, "regular", "mean")}>数据对照</a>}
      </nav>
      {canToggleLayout && <ArchiveLayoutSwitch view={layout} change={setLayout} latest={latest} />}
      {!showRankedSummary && cohortLabel && <p className="home-patch-sample">{cohortLabel}</p>}
    </div>}
    {view === "tier-wall" && <CompTierWall model={overview} from={home} conditions={tierConditions} items={season.items} cohortLabel={cohortLabel}
      placements={tierPlacements} editing={canEditCopy} onMove={moveTier}
      onEditCondition={canEditCopy && !ownerEditor.busy ? teamId => ownerEditor.open("tierCondition", teamId) : undefined} />}
    {showingTrends && <>
      {!compTrendPanelPaused && <HomeTrends season={season} sections={sections} from={home + "#comp-trends"}
        recommended={currentHomeRoutes.map(route => route.familyId)} hasArtifacts={!!artifactRanking} />}
      {artifactRanking && (compTrendPanelPaused
        ? <div id="comp-trends"><ArtifactTrendRanking ranking={artifactRanking} /></div>
        : <ArtifactTrendRanking ranking={artifactRanking} />)}
    </>}
    {!showingOverview && <>
    {showTiers && <div className="home-archive-tools">
      {showRankedSummary && <label className="home-stats-sort">
        <span className="sr-only">战绩排序</span>
        <select value={performance.metric + "-" + performance.direction} onChange={event => {
          const [metric, direction] = event.target.value.split("-");
          setPerformance(familySortFrom(parseGuideFilters({ sort: "mean", metric, direction })));
        }}>
          {(Object.entries(guideStatsMetricLabels) as [GuideFamilyMetric, string][]).map(([metric, label]) =>
            (metric === "mean" ? ["asc", "desc"] : ["desc", "asc"]).map(direction =>
              <option key={metric + "-" + direction} value={metric + "-" + direction}>排序 · {label} {direction === "asc" ? "↑" : "↓"}</option>
            )
          )}
        </select>
      </label>}
      {showRankedSummary && <div className="guide-rank-meta">
        <span>{cohortLabel && cohortLabel + " · "}{statsRows.length} 套体系{coreStatsRows.length > 0 && ` · ${coreStatsRows.length} 套核心`}{familyWindowNote && <> · {familyWindowNote}</>}</span>
        <details className="guide-rank-source"><summary>数据来源</summary>
          <div><a href={familyStats.sourceUrl} target="_blank" rel="noreferrer">MetaTFT</a> · {familyStats.queue} {familyStats.patch}
            {familyStats.updatedAt && <p>更新于 <time dateTime={familyStats.updatedAt} title="北京时间">{beijingDateTime.format(new Date(familyStats.updatedAt))}</time></p>}
          </div>
        </details>
      </div>}
      {costs.length > 0 && <div className="chip-group home-archive-costs" role="group" aria-label="主C费用">
        <button type="button" className="chip" aria-pressed={!cost} onClick={() => choose({ cost: 0 })}>全部</button>
        {costs.map(gold => <button type="button" key={gold} className={`chip cost-chip cost-${gold}`} aria-pressed={cost === gold}
          onClick={() => choose({ cost: cost === gold ? 0 : gold })}>
          <i aria-hidden />{gold} 费
        </button>)}
      </div>}
      {groupLinks.length > 0 && <nav className="home-group-jumps" aria-label="跳到阵容分组">
        {groupLinks.map(group => <a key={group.id} href={"#" + group.id}>{group.label}</a>)}
      </nav>}
    </div>}
    {displayedCount > 0 && <span role="status" className="sr-only">{displayedCount} 套阵容</span>}
    {inlineLookupErrored && <div className="quick-condition-empty" role="status">
      部分资料暂时无法读取
      <button type="button" onClick={() => {
        restoredInlineQuery.current = null;
        lastInlineSearchKey.current = null;
        setRetry(previous => ({ term: lookupTerm, attempt: previous.attempt + 1 }));
      }}>重试</button>
    </div>}
    {selectedGear && <HomeGearSearch hit={selectedGear} season={season} examples={gearExamples}
      filtered={hasFilter || conditions.length > 1} refreshing={lookup.phase === "ready" && lookup.refreshing} onToggleExclusion={setExclude} />}
    {(crossTab.length > 0 || (!wearerSearch && lookupGroups.length > 0)) && <div className="home-search-results">
      {crossTab.length > 0 && <section className="site-lookup-other" aria-labelledby="home-matching-guides">
        <h2 id="home-matching-guides">匹配的攻略</h2>
        {crossTab.map(({ section, data, team, augment }) => {
          const id = "match-" + section.id;
          const board = team && team.id !== section.primaryTeamId ? guideBoardName(team) : "";
          const lead = team && guideRoster(team, data, readingNotes(section, team, data).roles)[0]?.unit;
          const decision = team && decisions.get(`${section.id}:${team.id}`);
          const status = decision?.status;
          return <article id={"guide-card-" + id} key={id}>
            <a href={guideLink(section, team?.id, homeGuideReturn(home, id, team?.id))}
              data-home-board={team?.id} className="site-lookup-result guide-result-main">
              {lead && <img src={lead.image} width={34} height={34} className={"cost-" + lead.cost} alt="" loading="lazy" />}
              <span className="site-lookup-label">
                <strong>{section.title}</strong>
                {board && board !== section.title && <small>{board}</small>}
              </span>
              {status === "review" || status === "avoid"
                ? <span className="guide-review-badge" title={decision?.note}>{patchRecommendationLabels[status]}</span>
                : augment && <small>英雄强化</small>}
              <ChevronRight className="site-lookup-arrow" size={16} aria-hidden="true" />
            </a>
          </article>;
        })}
      </section>}
      {!wearerSearch && lookupGroups.length > 0 && <SiteSearchResults search={lookup} filter={group => lookupGroups.includes(group)} onToggleExclusion={setExclude} quiet />}
    </div>}
    {searching && <p className="site-lookup-message" role="status">正在搜索…</p>}

    {recommended && <>
      {homeOrder[0] === "intro" && intro}
      <PatchRecommendationList stats={!launchTransition || homeSelections.some(route => hasHomeRecommendationSample(route.rating)) ? recommendationSnapshot : undefined}
        mode={ownerEditor.enabled && !workspace ? undefined : dataMode ?? "auto"}
        onModeChange={automatic?.length
          ? next => { setPreference(next); setRatingFilter(undefined); } : undefined}
        useReaderLayout={season.id.startsWith("s19-live-") && recommendationSnapshot?.patch === "19.2b" &&
          !ownerEditor.enabled && !workspace && !needle && !hasFilter &&
          !homeSelections.some(row => row.override === "pin" || row.position !== undefined || row.decision?.group) &&
          !releases.home?.fields.recommendations?.some(row => row.override !== "exclude")}
        cards={recommendationCards} home={home} cohort={patch} tierFilter={{ ...tierSelection, change: setRatingFilter }}
        previousBuild={!!recommendationSnapshot && !currentHomeReady}
        selectedEntry={ownerEditor.active?.kind === "recommendations" ? ownerEditor.active.entry : undefined}
        onAddFeatured={canEditCopy && !ownerEditor.busy ? workspace?.addFeatured ?? (() => ownerEditor.open("addRecommendation")) : undefined}
        addFeaturedLabel={workspace ? "加到推荐栏" : undefined}
        onReorder={canEditCopy && ownerEditor.working && !ownerEditor.busy && !ownerEditor.conflict && !hasFilter && !needle && !exclude && !ratingFilter ? reorderHome : undefined}
        onEdit={editRecommendation && ((sectionId, teamId) => { setInlineCopy(undefined); editRecommendation(sectionId, teamId); })}
        onEditCopy={canEditCopy ? (sectionId, teamId) => setInlineCopy("recommendation:" + sectionId + ":" + teamId) : undefined}
        onEditTier={canEditCopy && !ownerEditor.busy ? (sectionId, teamId, tier) => {
          const rows = ownerEditor.working?.recommendations ?? [];
          const updated = setHomeRecommendationTier(rows, { sectionId, teamId }, tier, true);
          if (updated !== rows) ownerEditor.change({ recommendations: updated });
        } : undefined}
        renderCopyEditor={card => {
          const { sectionId, teamId } = card.rating;
          if (!canEditCopy || ownerEditor.active || inlineCopy !== "recommendation:" + sectionId + ":" + teamId) return;
          const opening = card.timing === undefined && card.upgrade === undefined ? card.opening : "";
          const setCopy = (copy: { timing?: string; upgrade?: string }) => setRecommendationCopy(sectionId, teamId, copy);
          const setTitle = (value?: string) => {
            const titles={...ownerEditor.working?.cardTitles};
            if (value === undefined) delete titles[teamId]; else titles[teamId]=value;
            ownerEditor.change({cardTitles: titles});
          };
          return <OwnerCardCopy title={card.title} {...copyFormActions}
            fields={[
              ...workspace ? [{name:"title",label:"卡片标题",limit:32,value:ownerEditor.working?.cardTitles?.[teamId] ?? card.title,onChange:setTitle}] : [],
              { name: "timing", label: workspace ? "开局" : "进场时机", value: card.timing ?? opening, onChange: timing => setCopy({ timing }) },
              { name: "upgrade", label: workspace ? "节奏" : "升等", value: card.upgrade ?? "", onChange: upgrade => setCopy(opening ? { timing: opening, upgrade } : { upgrade }) },
            ]}
            onRestore={() => { setCopy({ timing: undefined, upgrade: undefined }); if (workspace) setTitle(); }}
            onManage={editRecommendation && (() => { setInlineCopy(undefined); editRecommendation(sectionId, teamId); })} />;
        }} />
      {homeOrder[0] === "recommendations" && intro}
      {!hasGuideMatches && !showLookup && !searching && (needle || hasFilter ? emptyState : <div className="empty-inline">{!launchTransition && <p>{currentHomeEvidence ? "暂无符合条件的本版推荐" : "本版体系数据待更新"}</p>}
        {archiveLink}
      </div>)}
    </>}

    {ranked && statsRows.length > 0 && <>
      <GuideStatsTable rows={statsRows} metric={performance.metric} direction={performance.direction} onSort={metric => setPerformance(previous => ({
        metric, direction: previous.metric === metric ? (previous.direction === "asc" ? "desc" : "asc") : metric === "mean" ? "asc" : "desc",
      }))} />
    </>}
    {ranked && coreStatsRows.length > 0 && <section className="guide-core-stats-section" aria-labelledby="guide-core-stats-heading">
      <header className="guide-core-stats-head">
        <h3 id="guide-core-stats-heading">按核心棋子统计的阵容（{coreStatsRows.length} 套）</h3>
      </header>
      <GuideStatsTable rows={coreStatsRows} metric={coreSortMetric} direction={coreSortDirection} showPickRate={false} onSort={metric => setPerformance(previous => ({
        metric, direction: previous.metric === metric ? (previous.direction === "asc" ? "desc" : "asc") : metric === "mean" ? "asc" : "desc",
      }))} />
    </section>}
    {ranked && groups.length > 0 && <header className="guide-core-stats-head"><h3>匹配的攻略</h3></header>}
    {!recommended && (groups.length > 0 || directory.cold.length > 0) && <div className="guide-sections">{groups.map(([name, entries], index) => {
      const preview = archiveReady ? entries : entries.slice(0, index === 0 ? 6 : 2);
      const cards = renderCards(preview, name, index === 0);
      const textLinks = !archiveReady && preview.length < entries.length && <noscript>
        <ul>{entries.slice(preview.length).flatMap(card => [card, ...(card.otherRoutes ?? [])]).map(({ section, team, cardId, routeName }) => <li key={cardId}>
          <a href={guideLink(section, team?.id, homeGuideReturn(home, cardId, team?.id))}>{routeName ?? section.title}</a>
        </li>)}</ul>
      </noscript>;
      const headingId = "guide-group-" + index;
      return name ? <section key={name} id={name === backupCategory ? "backup-guides" : undefined} className="guide-section"
        aria-labelledby={headingId} data-hero-conditions={heroConditionGroup || undefined}>
        <h2 id={headingId}>{name}</h2>
        {index === 0 && groupLinks.length > 0 && <details className="home-group-jump-mobile"><summary>跳到分组</summary><div>
          {groupLinks.map(group => <a key={group.id} href={"#" + group.id} onClick={event => { event.currentTarget.closest("details")!.open = false; }}>{group.label}</a>)}
        </div></details>}
        {cards}
        {textLinks}
      </section> : <Fragment key={name}>{cards}{textLinks}</Fragment>;
    })}
      {directory.cold.length > 0 && <details className="guide-section guide-cold" data-home-fold="cold-guides">
        <summary>冷门阵容</summary>
        {renderCards(directory.cold, "冷门阵容", false)}
      </details>}
    </div>}
    {latest && latestLimit === latestDefaultLimit && latestCards.length > latestDefaultLimit && <div className="home-latest-more">
      <a href={homeLink(view, active, sort, latestExpandedLimit)} onClick={event => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        window.history.pushState({ ...window.history.state, homeGuideVisit: null }, "", event.currentTarget.href);
        focusNextLatestCard.current = true;
        setLatestLimit(latestExpandedLimit);
      }}>查看 {Math.min(latestExpandedLimit, latestCards.length)} 套</a>
    </div>}
    {wearerSearch && lookupGroups.length > 0 && <div className="home-search-results">
      <SiteSearchResults search={lookup} filter={group => lookupGroups.includes(group)} quiet />
    </div>}
    {!recommended && !hasGuideMatches && !searching && (ranked || !showLookup) && emptyState}
    </>}
    </>}
  </div>;
}
