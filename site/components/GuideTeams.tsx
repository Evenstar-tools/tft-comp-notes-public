"use client";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import { ArrowRight, ArrowUpRight, ChevronDown, Columns2, ImageDown, Maximize2, X } from "lucide-react";
import { formatGameCount } from "@/lib/game-count";
import "./guide-compare.css";
import { Board } from "./Board";
import { GuideCornerSwitch } from "./GuideCornerSwitch";
import { GuideEquipment } from "./GuideEquipment";
import { GuideEquipmentConditions } from "./GuideEquipmentConditions";
import { GuideEditorLink } from "./GuideEditorLink";
import { guideBoardCorePlacement, guideCorePlacement, guideSettlementLevels, guideFeaturesForSystem, guideStarComparisons, guideStatsLaunch, teamPlacement } from "./GuidePlacement";
import { GuideFeatureBadges } from "./GuideFeatureBadges";
import { GuideFixedMatchSummary, GuideMatchStats, guideMatchEvidence, type MatchStatsView } from "./GuideMatchStats";
import { ItemIcon } from "./ItemIcon";
import { QiyanaMedleys } from "./QiyanaMedleys";
import { hasQiyanaFormations, qiyanaFormation } from "@/domain/qiyana-guide";
import { GUIDE_SECTION_IDS } from "@/domain/guide-identities";
import { GuideBoardZoom } from "./GuideBoardZoom";
import { useOwnerSession } from "./OwnerSession";
import { OwnerEditBar, OwnerEditFlag, OwnerInlineEdit, OwnerPageDrawer, useOwnerPageEditor } from "./OwnerPageEditor";
import { findPlayerGuideTeam, isPlayerTeamStorageKey, readPlayerTeams, samePlayerBoard } from "./player-team-storage";
import { sectionTeams } from "@/domain/document-flow";
import { guideTraitCounts, allBlocks, boardLevel, guideActionSummary, guideBoardKind, guideBoardName, guideEditorTitle, guideFacets, guideLink, guidePlaystyle, guideRoute, guideStageCredit, guideStrategyLabel, oceanGravesUnlockBoardId, primaryFirst, readingNotes, sourceSummary, type GuideRole } from "@/domain/guide-reading";
import { canonicalGuidePath, resolveBoardTeamIdFor } from "@/domain/guide-slugs";
import { optionalGuideStage } from "@/domain/guide-choices";
import { placementEvidenceKind, type PlacementRating } from "@/domain/guide-placement";
import placementBatch from "@/data/guide-placement.json";
import { pilot } from "@/domain/position-pilot";
import { usePublishedPosition } from "@/hooks/use-published-position";
import { compactGuideParagraph, compactUtilityCopy, hasGuideLinks, rememberGuideCopy } from "@/domain/guide-copy";
import { auroraLeftLayout, gravesDoorLayout, guideFlexPreview, reviewedGuidePhases } from "@/domain/guide-execution";
import { conditionFromReader, guideConditionsAnchor, guideEquipmentConditions, guideReferenceConditions, sharedConditionBoard } from "@/domain/guide-equipment-conditions";
import { authoredDirectoryRoute, foldedGuideBoards, isArchivedRerollBoard, rerollRoute } from "@/domain/reroll-stages";
import { boardTraitLink } from "@/domain/trait-performance";
import { editorLink, itemLink, posterShareLink, readPosterShare, type PosterShare } from "@/domain/links";
import { smeechGuideHand, smeechUnlockPath } from "@/domain/smeech-links";
import { posterStageTitle } from "@/domain/poster";
import { boardStages, readTeamStage, stageLabels } from "@/domain/team-stages";
import { isOwnerStageParent } from "@/domain/owner-guide-stages";
import { guidePrimaryOption } from "@/domain/owner-guide-overlays";
import { boardPopulation, traitGroup, usedPopulation } from "@/domain/team";
import { displayTraitNames } from "@/domain/trait-names.mjs";
import { heroAugmentForGuide, heroAugmentCategory, omitRepeatedHeroEntry } from "@/domain/hero-augments";
import familyData from "@/data/guide-family-stats.json";
import { currentFamilyConditionStats, familyRosterMatches, guideFamilyRows, recommendationTier, type GuideFamilyBatch } from "@/domain/guide-family-stats";
import currentPatch from "@/data/current-patch.json";
import type { Section } from "@/domain/document";
import { guideContentBlocks, type GuideFields } from "@/domain/owner-content";
import { boardRosterChange, familyVariants, groupGuides, type PosterVariant } from "@/domain/guide-families";
import { boardDetailName } from "@/domain/board-label";
import { currentLaunchGuideFamily, guideBoardSwaps, guidePromotionRows, guideSystemDisplay, guideSystemDisplayBoards, guideSystemPhases, guideSystemSample, systemMeanTone, type GuideSystem } from "@/domain/guide-variant-strip";
import type { BoardStage, Season, Team } from "@/domain/types";
import { season, unitMap } from "@/data";
import { sameEdition } from "@/domain/version-updates";
import "./guide-execution.css";

const GuideBoardPositionEditor = dynamic(() => import("./GuideBoardPositionEditor").then(module => module.GuideBoardPositionEditor));
const GuideCompareDialog = dynamic(() => import("./GuideCompareDialog"));
const GuidePoster = dynamic(() => import("./GuidePoster").then(module => module.GuidePoster), {
  loading: () => <p className="muted" role="status">正在打开一图流…</p>,
});
const UnitDetails = dynamic(() => import("./UnitBrowser").then(module => module.UnitDetails), {
  loading: () => <p className="muted" role="status">正在加载英雄资料…</p>,
});

export type GuidePassage = { source: string; text: string; brief: boolean; blockId?: string; linked?: boolean };
export type GuidePatchAdvice = { teamId: string; note: string; label: string; href: string };

const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const familyStats = familyData as GuideFamilyBatch;
const sampleScopes = { fixed: "固定终盘", core: "核心样本", lineup: "名单共现", augment: "强化样本" };
const stageNameParts = /^([一二三四五六七八九十\d]+)(级|人口)\s*·\s*(.+)$/;

// The column heading already says 三星. Keep trait and equipment requirements visible.
function starRowLabel({ sampleLabel, conditions }: PlacementRating & { sampleLabel: string }) {
  const label = sampleLabel.replaceAll("三星三件 · ", "（3件）＋").replaceAll("三星三件", "（3件）")
    .replace(/(?:均|双)?三星$/, "");
  const names = conditions?.units?.map(unit => unitMap.get(unit.unitId)?.name);
  return names && names.every(Boolean) && names.join("") === label ? names.join("、") : label;
}

function GuideVariantList({ id, overflow, currentKey, children }: {
  id: string; overflow: boolean; currentKey?: string; children: ReactNode;
}) {
  const drag = useRef<{ pointerId: number; startX: number; startScroll: number } | null>(null);
  const dragged = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  // The board being read must stay visible when the strip scrolls sideways.
  useEffect(() => {
    const element = list.current;
    const item = element?.querySelector<HTMLElement>(":scope > li[data-current]");
    if (!element || !item || element.scrollWidth <= element.clientWidth) return;
    const box = element.getBoundingClientRect(), target = item.getBoundingClientRect();
    if (target.left < box.left || target.right > box.right) element.scrollLeft += target.left - box.left;
  }, [currentKey]);

  function finishDrag(event: PointerEvent<HTMLUListElement>) {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    delete event.currentTarget.dataset.dragging;
  }

  return <ul ref={list} id={id} className="guide-variant-strip-list" role="list" data-overflow={overflow || undefined}
    onPointerDown={event => {
      dragged.current = false;
      const list = event.currentTarget;
      if (!overflow || event.pointerType !== "mouse" || event.button !== 0 || list.scrollWidth <= list.clientWidth) return;
      drag.current = { pointerId: event.pointerId, startX: event.clientX, startScroll: list.scrollLeft };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (!start || start.pointerId !== event.pointerId || !(event.buttons & 1)) return;
      const list = event.currentTarget;
      const delta = event.clientX - start.startX;
      if (!dragged.current) {
        if (Math.abs(delta) < 6) return;
        dragged.current = true;
        list.dataset.dragging = "true";
        list.setPointerCapture(event.pointerId);
      }
      list.scrollLeft = start.startScroll - delta;
    }}
    onPointerUp={finishDrag} onPointerCancel={finishDrag} onLostPointerCapture={finishDrag}
    onDragStart={event => { if (drag.current) event.preventDefault(); }}
    onClickCapture={event => {
      if (!dragged.current || event.detail === 0) return;
      dragged.current = false;
      event.preventDefault();
      event.stopPropagation();
    }}>
    {children}
  </ul>;
}

export function GuideTeams({ section: source, data, initialTeam, defaultTeam, initialStage, initialFlex, publicationId, returnTo, renderHeader, renderNotes, variants, systems, openPoster, initialPosterShare, patchAdvice }: {
  section: Section; data: Season; initialTeam?: string; defaultTeam?: string; publicationId?: string; returnTo?: string;
  renderHeader?: (team: Team, performance?: ReactNode, owner?: { title?: string; editTitle?: ReactNode }) => ReactNode;
  initialStage?: BoardStage; initialFlex?: string;
  renderNotes?: (team: Team, passages: GuidePassage[], roles: GuideRole[]) => ReactNode;
  variants?: Record<string, PosterVariant[]>; openPoster?: boolean; initialPosterShare?: PosterShare;
  systems?: GuideSystem[];
  patchAdvice?: GuidePatchAdvice[];
}) {
  const savedTeams = primaryFirst(sectionTeams(source), source.primaryTeamId);
  const initialBoard = savedTeams[0];
  const defaultTeamId = defaultTeam ?? source.ownerPrimaryTeamId ?? source.reroll?.entryTeamId ?? initialBoard?.id;
  const [selectedTeam, setTeam] = useState(initialTeam);
  const [selectedStage, setSelectedStage] = useState(initialStage);
  const [selectedFlex, setSelectedFlex] = useState(initialFlex);
  const [selectedPiece, setPiece] = useState("");
  const [previousTeam, setPrevious] = useState("");
  const [showStage, setStage] = useState(false);
  const sampleId = useId();
  const variantOptionsId = useId();
  const [variantOpen, setVariantOpen] = useState(false);
  const variantTrigger = useRef<HTMLButtonElement>(null);
  const [sampleView, setSampleView] = useState<MatchStatsView>();
  const [routeNote, setRouteNote] = useState("");
  const [comparing, setComparing] = useState(false);
  const returnToStage = useRef(false);
  const stageHeading = useRef<HTMLDivElement>(null);
  const [zoomed, setZoomed] = useState(false);
  const [showPoster, setShowPoster] = useState(!!openPoster);
  const [posterShare, setPosterShare] = useState(initialPosterShare);
  const [posterHistoryKey, setPosterHistoryKey] = useState(0);
  const [playerTeams, setPlayerTeams] = useState<Team[]>([]);
  const [playerView, setPlayerView] = useState<string>();
  const [targetLeft, setTargetLeft] = useState(false);
  const detailView = !!publicationId;
  const board = useRef<HTMLDivElement>(null);
  const matchDetails = useRef<HTMLDetailsElement>(null);
  const pieceTitle = useRef<HTMLHeadingElement>(null);
  const pieceOrigin = useRef<{ trigger: HTMLButtonElement; top: number } | null>(null);
  const { session, error: sessionError } = useOwnerSession();
  const cloudOwner = session?.isOwner && session.databaseConfigured;
  const cloudWriter = cloudOwner && session.permissions?.includes("draft:write");
  const currentEdition = sameEdition(data.id, season.id);
  const canReadPlayerTeams = !!publicationId && currentEdition && !cloudOwner && (!!session || !!sessionError);
  const editBoard = savedTeams.find(entry => entry.id === (selectedTeam ?? defaultTeamId)) ?? initialBoard;
  const editStage = editBoard?.mainStage ?? "late";
  const editStageActive = !selectedStage || selectedStage === editStage ||
    selectedStage === "late" || !editBoard?.stages?.[selectedStage]?.pieces.length;
  const editFlex = editBoard && editStageActive && guideFlexPreview(source.id, editBoard, data);
  const canEditTarget = editBoard && cloudOwner && publicationId && currentEdition && editStageActive &&
    (!editFlex || selectedFlex !== editFlex.id) && !source.webStageParents?.[editBoard.id];
  const canPublishPage = session?.permissions?.includes("publish");
  const ownerEditor = useOwnerPageEditor<GuideFields>(canEditTarget ? { sectionId: source.id, teamId: editBoard.id } : undefined);
  const [spread, setSpread] = useState(false);
  const [mirrored, setMirrored] = useState(false);
  const formations = detailView && currentEdition && !ownerEditor.editing && editStageActive &&
    editBoard && hasQiyanaFormations(source.id, editBoard);
  const live = usePublishedPosition(source, editBoard, detailView && currentEdition && sameEdition(data.id, pilot.season) && !cloudOwner && editStageActive && !selectedFlex);
  const section = useMemo(() => formations ? qiyanaFormation(source, spread, mirrored) : live.section,
    [source, live.section, formations, spread, mirrored]);
  const teams = section === source ? savedTeams : primaryFirst(sectionTeams(section), section.primaryTeamId);
  const primary = teams[0];
  const ownerFields = ownerEditor.previewFields;
  const previewPrimary = teams.find(entry => entry.id === ownerFields?.primaryTeamId);
  const team = previewPrimary ?? (section === source ? editBoard : teams.find(t => t.id === editBoard.id) ?? editBoard);
  useEffect(() => {
    if (!canReadPlayerTeams) return;
    function refreshPlayerTeams() {
      try { setPlayerTeams(readPlayerTeams()); }
      catch { setPlayerTeams([]); }
    }
    function refreshFromStorage(event: StorageEvent) {
      if (event.key === null || isPlayerTeamStorageKey(event.key)) refreshPlayerTeams();
    }
    refreshPlayerTeams();
    window.addEventListener("storage", refreshFromStorage);
    window.addEventListener("pageshow", refreshPlayerTeams);
    return () => {
      window.removeEventListener("storage", refreshFromStorage);
      window.removeEventListener("pageshow", refreshPlayerTeams);
    };
  }, [canReadPlayerTeams]);
  const localFamily = useMemo(() => variants ? undefined : groupGuides([section], data, teamPlacement)[0], [variants, section, data]);
  useEffect(() => {
    if (!publicationId) return;
    function navigate() {
      const params = new URL(window.location.href).searchParams;
      const wantsPoster = params.get("poster") === "1";
      returnToStage.current = false;
      setTeam(resolveBoardTeamIdFor(section, params.get("team") ?? undefined));
      setSelectedStage(boardStages.find(stage => stage === params.get("stage")));
      setSelectedFlex(params.get("flex") ?? undefined);
      setStage(false); setRouteNote(""); setPiece(""); setPrevious(""); setZoomed(false); setSampleView(undefined); setVariantOpen(false);
      setShowPoster(wantsPoster);
      setPosterShare(wantsPoster ? readPosterShare(params.get("posterFormat"), params.get("posterStages")) : undefined);
      setPosterHistoryKey(key => key + 1);
    }
    window.addEventListener("popstate", navigate);
    return () => window.removeEventListener("popstate", navigate);
  }, [publicationId, section]);
  const closePiece = useCallback(() => {
    const origin = pieceOrigin.current;
    setPiece("");
    pieceOrigin.current = null;
    if (!origin) return;
    requestAnimationFrame(() => {
      if (!origin.trigger.isConnected) return;
      origin.trigger.focus({ preventScroll: true });
      window.scrollBy({ top: origin.trigger.getBoundingClientRect().top - origin.top, behavior: "instant" });
    });
  }, []);
  useEffect(() => {
    if (!selectedPiece) return;
    pieceTitle.current?.focus({ preventScroll: true });
    const heading = pieceTitle.current;
    if (heading) {
      const roomBelow = window.innerHeight - heading.getBoundingClientRect().top;
      heading.scrollIntoView({ block: roomBelow < 250 ? "start" : "nearest" });
    }
    function dismissOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
      event.preventDefault();
      closePiece();
    }
    window.addEventListener("keydown", dismissOnEscape);
    return () => window.removeEventListener("keydown", dismissOnEscape);
  }, [selectedPiece, closePiece]);
  useLayoutEffect(() => {
    if (!returnToStage.current) return;
    returnToStage.current = false;
    const heading = stageHeading.current;
    if (!heading) return;
    heading.focus({ preventScroll: true });
    heading.scrollIntoView({ block: "start", behavior: "instant" });
  }, [team?.id, selectedStage]);
  if (!team) return null;
  const launchStats = guideStatsLaunch(data.id);
  const currentSystem = systems?.find(system => system.sectionId === section.id && system.boardIds.includes(team.id));
  const mainTeamId = ownerFields?.primaryTeamId ?? (ownerEditor.editing ? ownerEditor.working?.primaryTeamId : undefined) ?? defaultTeamId;
  // Publishers can still promote a folded route while editing. Draft previews use the reader’s choices.
  const editVariants = !!canPublishPage && ownerEditor.editing && !ownerEditor.previewing;
  const variantDisplay = systems && guideSystemDisplay(systems, section.id, mainTeamId, editVariants);
  const archived = isArchivedRerollBoard(section, team.id);
  const backups = detailView ? foldedGuideBoards(section, teams).filter(({ board }) =>
    !editVariants || !variantDisplay?.ordered.some(system => system.sectionId === section.id && system.teamId === board.id)) : [];
  const backup = backups.find(option => option.board.id === team.id);
  const preferCoreComparison = authoredDirectoryRoute(section, team.id)?.preferCoreComparison;
  const systemBoards = archived ? [team] : currentSystem ? teams.filter(board => currentSystem.boardIds.includes(board.id)) : teams;
  const systemEntry = currentSystem && systemBoards.find(board => board.id === currentSystem.teamId);
  const displayedSystemBoards = currentSystem ? guideSystemDisplayBoards(section, systemBoards, team) : systemBoards;
  const formationId = rerollRoute(section, team)?.final.id ?? team.id;
  const siblings = variants?.[team.id] ?? variants?.[formationId] ?? (localFamily && familyVariants(localFamily, formationId));
  const mainStage = team.mainStage ?? "late";
  const authoredStages = boardStages.filter(stage => stage === mainStage || (stage !== "late" && team.stages?.[stage]?.pieces.length));
  const activeStage = selectedStage && authoredStages.includes(selectedStage) ? selectedStage : mainStage;
  const mainBoardActive = activeStage === mainStage;
  const flexPreview = mainBoardActive ? guideFlexPreview(section.id, team, data) : undefined;
  const showFlex = !!flexPreview && selectedFlex === flexPreview.id;
  const officialBoard = mainBoardActive ? showFlex ? flexPreview!.liveTeam : team
    : { ...readTeamStage(team, activeStage), id: team.id + "-" + activeStage };
  function boardViewLink(stage?: BoardStage, flex?: string) {
    return canonicalGuidePath(section, team.id, { from: returnTo, stage: stage === mainStage ? undefined : stage, flex });
  }
  const guideHref = publicationId ? boardViewLink(activeStage, showFlex ? flexPreview?.id : undefined) : undefined;
  const webStageParent = section.webStageParents?.[team.id];
  const canEditPositions = canEditTarget && ownerEditor.editing;
  const boardFields = team.id === editBoard.id ? ownerFields : undefined;
  const publicBoardName = boardFields?.boardTitle ?? team.ownerBoardTitle;
  const ownerEditTitle = ownerEditor.editing && <OwnerInlineEdit label="编辑阵容名称" onClick={() => ownerEditor.open("identity")} />;
  const isVariantSystem = !backup && !!variantDisplay && variantDisplay.ordered.length >= 2 && !!currentSystem &&
    currentSystem !== variantDisplay.ordered[0];
  const editorBoardName = guideBoardName(team);
  const editorTitle = guideEditorTitle(section.title, editorBoardName,
    isVariantSystem && !/变[种阵]/.test(editorBoardName) ? "变种" : "",
    !mainBoardActive ? stageLabels[activeStage] : "",
    showFlex && flexPreview ? flexPreview.incoming.name + "替" + flexPreview.outgoing.name : "");
  const sourceGuide = guideHref && { sectionId: section.id, teamId: team.id, href: guideHref, title: editorTitle };
  const localTeam = canReadPlayerTeams && sourceGuide ? findPlayerGuideTeam(playerTeams, sourceGuide) : undefined;
  const hasPlayerBoard = !!localTeam && !samePlayerBoard(localTeam, formations ? editBoard : officialBoard);
  const showPlayerBoard = hasPlayerBoard && playerView === guideHref;
  const leftLayout = detailView && mainBoardActive && !showPlayerBoard && !showFlex && !ownerEditor.editing
    ? auroraLeftLayout(section.id, officialBoard) : undefined;
  const shownBoard = showPlayerBoard && localTeam ? {
    ...officialBoard, pieces: localTeam.pieces, instrumentPositions: localTeam.instrumentPositions,
  } : targetLeft && leftLayout ? leftLayout : officialBoard;
  const boardData = showPlayerBoard ? season : data;
  const doorLayout = detailView && mainBoardActive && !showPlayerBoard && !showFlex && gravesDoorLayout(section.id, shownBoard);
  const posterBoard = showFlex || hasPlayerBoard || leftLayout ? shownBoard : team;
  // 完整一图流还会从章节里取后续人口，跟随当前对位。
  const posterSection = showPoster && targetLeft && leftLayout ? {
    ...section, teams: sectionTeams(section).map(entry => auroraLeftLayout(section.id, entry) ?? entry),
  } : section;
  const stageTeams = teams.filter(entry => guideBoardKind(section, entry, primary) === "过渡")
    .sort((a, b) => boardLevel(section, a) - boardLevel(section, b));
  const route = guideRoute(section, teams, team);
  const kind = guideBoardKind(section, team, primary);
  const mainRoute = !route && section.reroll && kind === "变阵" ? guideRoute(section, teams, primary) : undefined;
  const reviewedPhases = reviewedGuidePhases(section.id, teams, data);
  const authoredPhases = reviewedPhases ?? route?.phases;
  const fallbackPhases = (!currentSystem || systemBoards.includes(primary)) ? mainRoute?.phases.filter(step => step.team) : undefined;
  const { sameLevelSwaps, substitutes, swapIds } = guideBoardSwaps(section, displayedSystemBoards, detailView && !ownerEditor.editing);
  const phaseBoards = displayedSystemBoards.filter(board => board.id === team.id || !swapIds.has(board.id));
  const phaseSteps = backup ? [] : systemEntry ? guideSystemPhases(phaseBoards, systemEntry, team, authoredPhases ?? fallbackPhases ?? [], section) : authoredPhases;
  const existingPhases = phaseSteps ?? fallbackPhases ?? [];
  const stageRouteParent = section.reroll?.stages.find(stage => stage.teamId === team.id && stage.boardRole === "stage")?.parentTeamId;
  const extraStages = teams.filter(board => section.webStageParents?.[board.id] === (stageRouteParent ?? team.id) &&
    !existingPhases.some(step => step.team?.id === board.id));
  const linkedPhases = [...extraStages.map(board => ({ label: guideBoardName(board), text: "", team: board })), ...existingPhases];
  // 收起单纯补位的阶段，下一步、解锁提示和当前直达盘仍按完整路线显示。
  const commonPhases = detailView && !ownerEditor.editing ? linkedPhases.filter(step =>
    !step.team || step.team.id === team.id || !optionalGuideStage(section, step.team)) : linkedPhases;
  const firstPhases = commonPhases.length <= 4 ? commonPhases
    : commonPhases.at(-1)?.team ? [...commonPhases.slice(0, 2), commonPhases.at(-1)!] : commonPhases.slice(0, 3);
  const remainingPhases = linkedPhases.filter(step => !firstPhases.includes(step));
  const boardNameInPhase = detailView && firstPhases.some(step => step.team?.id === team.id);
  const editBoardName = ownerEditor.editing && <OwnerInlineEdit label="编辑棋盘名称" onClick={() => ownerEditor.open("board")} />;
  const linkedChoices = route?.choices ?? mainRoute?.choices ?? [];
  const compactChoices = !detailView && linkedChoices.some(choice => choice.team?.boardRole === "variant");
  const alternatives = teams.filter(option => !stageTeams.includes(option) && !isArchivedRerollBoard(section, option.id));
  const oceanBoards = teams.some(board => board.id === oceanGravesUnlockBoardId)
    ? teams.filter(board => board.id !== oceanGravesUnlockBoardId) : undefined;
  const posterVariants = oceanBoards ? oceanBoards.map(board => ({
    sectionId: section.id, teamId: board.id, change: "", pooled: false, title: guideBoardName(board),
  })) : [...new Map([
    ...[...(section.reroll ? route?.phases.flatMap(step => step.team ?? []) ?? [] : []), ...alternatives]
      .filter(option => option.id !== team.id).map(option => ({
      sectionId: section.id, teamId: option.id, title: posterStageTitle(option, section), change: "", pooled: false,
    })),
    ...(siblings ?? []),
  ].map(variant => [variant.teamId, variant])).values()];
  const augment = heroAugmentForGuide(section);
  const equipmentConditions = guideEquipmentConditions(section, teams, data, undefined, team);
  const referenceConditions = guideReferenceConditions(section, teams, data, team);
  const conditionSample = detailView ? currentFamilyConditionStats(familyStats, data.id, currentPatch, section.id) : undefined;
  const conditionSampleBoard = conditionSample && teams.find(board => board.id === conditionSample.teamId);
  const conditionSampleFamily = conditionSample && familyStats.rows.find(stat => String(stat.clusterId) === conditionSample.clusterId);
  const activeConditionSample = conditionSampleBoard && conditionSampleFamily &&
    familyRosterMatches(conditionSampleFamily, conditionSampleBoard) ? conditionSample : undefined;
  const inlineAugment = augment && equipmentConditions?.rows.some(row => row.id === augment.id);
  const augmentUnitName = inlineAugment ? data.units.find(unit => unit.id === augment.unitId)?.name : undefined;
  const heroGuide = !!augment || section.category === heroAugmentCategory;
  const { fixedStatsOnly, swapCore, missingCarry, preferredCore } = guideBoardCorePlacement(
    section, team, currentSystem?.preferredCore, detailView && swapIds.has(team.id));
  const familyRows = systems ? systems.flatMap(system => {
    const anchor = system.sectionId === section.id && teams.find(board => board.id === system.teamId);
    return anchor && system.stat ? [{ stat: system.stat, team: anchor, boards: teams.filter(board => system.boardIds.includes(board.id)) }] : [];
  }) : !launchStats || currentLaunchGuideFamily(familyStats, data.id, currentPatch)
    ? guideFamilyRows(familyStats, data.id, section.id, teams).filter(({ stat }) =>
      Boolean(stat.heroAugment) === heroGuide && (!launchStats || recommendationTier(stat) !== "review" && stat.games >= placementBatch.minGames))
    : [];
  const matchingFamily = familyRows.filter(row => row.boards.some(board => board.id === team.id) && familyRosterMatches(row.stat, team));
  const managedStageStats = section.webStageStats?.[team.id];
  const overall = !fixedStatsOnly && matchingFamily.length === 1 ? matchingFamily[0].stat : undefined;
  const showMatchStats = !(team.pilotApplied && team.publishedRosterNeedsReview) && mainBoardActive && !showFlex && managedStageStats !== false;
  const editedBoardSample = team.publishedRosterChanged && teamPlacement(team, section, "fixed");
  const stageSample = managedStageStats && teamPlacement(team, section, "fixed");
  const systemCore = detailView && showMatchStats && !fixedStatsOnly ? preferredCore : undefined;
  const nativeOverview = systemCore ? undefined : overall;
  const placement = systemCore ?? (managedStageStats !== undefined
    ? detailView && showMatchStats && stageSample && !stageSample.sourcePeriod && stageSample.games >= placementBatch.minGames ? stageSample : undefined
    : detailView && showMatchStats && !overall && !heroGuide
    ? team.publishedRosterChanged
      ? !fixedStatsOnly && editedBoardSample && !editedBoardSample.sourcePeriod && editedBoardSample.games >= placementBatch.minGames ? editedBoardSample : undefined
      : fixedStatsOnly || missingCarry
      ? preferredCore
      : guideCorePlacement(section, systemBoards, systemEntry?.id ?? team.id)
    : undefined);
  const overview = detailView && (showMatchStats ? nativeOverview ?? placement : undefined);
  const evidence = placement && placementEvidenceKind(placement);
  const scope = evidence ? sampleScopes[evidence] : "体系战绩";
  const patch = placement?.patch ?? familyStats.patch;
  const mean = overview ? overview.mean : undefined;
  const featureTeam = nativeOverview ? nativeOverview.teamId ?? matchingFamily[0]?.team.id : placement?.systemSample ? placement.conditions?.teamId : undefined;
  const features = featureTeam && mean !== undefined ? guideFeaturesForSystem({ sectionId: section.id, teamId: featureTeam,
    clusterId: nativeOverview && String(nativeOverview.clusterId) }, mean, data.id) : [];
  const settlements = guideSettlementLevels(section, systemBoards, systemCore);
  const meanLabel = settlements.length ? "全等级均名" : systemCore ? "体系均名" : nativeOverview ? "均名" : evidence === "core" ? "核心均名" : evidence === "lineup" ? "名单共现均名" : evidence === "fixed" ? "棋盘均名" : "均名";
  const topFour = overview && overview.topFourRate !== undefined && mean !== undefined
    ? percent.format(overview.topFourRate) : undefined;
  const win = overview && overview.winRate !== undefined && mean !== undefined
    ? percent.format(overview.winRate) : undefined;
  const tone = nativeOverview ? systemMeanTone(mean) : (placement?.tone ?? systemMeanTone(mean));
  function openMatchStats() {
    if (matchDetails.current) matchDetails.current.open = true;
    setSampleView(evidence === "core" || evidence === "lineup" ? "carry" : evidence === "fixed" ? "board" : "family");
  }
  const performance = overall && <a className="guide-family-rating" href={showMatchStats ? "#" + sampleId : overall.url}
    onClick={() => setSampleView("family")} title={overall.sourceName + " · " + familyStats.patch}>
    <span>均名</span><strong>{overall.mean.toFixed(2)}</strong><small>{formatGameCount(overall.games)} 场</small>
  </a>;
  const routeBoardIds = new Set([...linkedPhases, ...linkedChoices].map(step => step.team?.id));
  const otherStages = backup ? [] : stageTeams.filter(option => !routeBoardIds.has(option.id) &&
    !section.reroll?.stages.some(stage => stage.teamId === option.id));
  const simpleStages = !systemEntry && !oceanBoards && !linkedPhases.length && !linkedChoices.length &&
    otherStages.length > 0 && otherStages.length < 3 && teams.length === otherStages.length + 1;
  const simpleBoards = [...otherStages, primary];
  const notes = readingNotes(section, team, data);
  const currentChoice = route?.choices?.find(choice => choice.team?.id === team.id);
  const openingText = currentChoice ? route?.opening || notes.opening : notes.opening;
  const introTeam = simpleStages ? primary : team;
  const introText = introTeam.id === team.id ? openingText : readingNotes(section, introTeam, data).opening;
  const boardPhaseIndex = phaseSteps?.findIndex(step => step.team?.id === team.id) ?? -1;
  const phaseIndex = routeNote ? (phaseSteps?.findIndex(step => step.label === routeNote) ?? -1) : boardPhaseIndex;
  const currentPhase = phaseIndex >= 0 ? phaseSteps?.[phaseIndex] : undefined;
  const nextPhase = currentPhase && phaseSteps?.[phaseIndex + 1];
  const nextBoard = nextPhase?.team;
  const advice = team.pilotApplied && (team.pilotApplied.opening || team.pilotApplied.rhythm || team.publishedRosterNeedsReview)
    ? undefined : patchAdvice?.find(entry => entry.teamId === team.id);
  const independentRoute = isVariantSystem && !!systemEntry &&
    section.reroll?.stages.some(stage => stage.parentTeamId === systemEntry.id && stage.boardRole === "stage" && !stage.archived);
  const entry = detailView && !independentRoute ? sourceSummary(section) : undefined;
  const blocks = allBlocks(section.blocks);
  const passages: GuidePassage[] = [];
  const seenCopy = new Set<string>();
  const authoredOpening = ownerFields?.opening ?? section.ownerOpening;
  const authoredNotes = boardFields?.notes ?? team.ownerNotes;
  for (const [raw, copyBoard] of [[authoredOpening ?? entry, primary],
    [authoredOpening === undefined ? introText : undefined, introTeam],
    [authoredOpening === undefined ? openingText : undefined, team],
    [authoredNotes ?? currentPhase?.text ?? currentChoice?.text, team]] as const) {
    const source = raw?.trim();
    if (!source || passages.some(passage => passage.source.includes(source))) continue;
    const separator = source.search(/[：:]/);
    const prefix = separator < 0 ? source : source.slice(0, separator).trim();
    const body = [copyBoard.name, guideBoardName(copyBoard), section.title].includes(prefix) ? source.slice(separator < 0 ? source.length : separator + 1).trim() : source;
    const block = blocks.find(block => block.type === "text" && !block.label && block.text?.trim() === source);
    const linked = block && hasGuideLinks(block);
    const visibleBody = inlineAugment ? omitRepeatedHeroEntry(body, augment, augmentUnitName) : body;
    const copyAdvice = copyBoard.id === team.id ? advice : patchAdvice?.find(entry => entry.teamId === copyBoard.id);
    const text = linked ? body : compactGuideParagraph(visibleBody, copyBoard, data, seenCopy, copyAdvice?.note);
    if (!text) continue;
    rememberGuideCopy(text, seenCopy);
    passages.push({ source, text, brief: !linked && !text.includes("\n") && text.length <= 90, blockId: block?.id, linked });
  }
  const otherVariants = alternatives.filter(option => !routeBoardIds.has(option.id));
  const separateVariants = otherVariants.filter(option => !siblings?.some(s => s.teamId === option.id));
  const stagedVariants = !!section.reroll && linkedPhases.length > 0 && !linkedChoices.length &&
    separateVariants.length > 0 && separateVariants.every(option => guideBoardKind(section, option, primary) === "变阵");
  const compactControls = compactChoices || stagedVariants;
  const otherSiblings = siblings?.filter(option => !routeBoardIds.has(option.teamId));
  const stageOptions = (routeBoardIds.has(primary.id) || separateVariants.some(option => option.id === primary.id)
    ? otherStages : [primary, ...otherStages]).filter(option => option.id !== team.id);
  const active = (entry: Team) => guideTraitCounts(entry, boardData).filter(trait => traitGroup(trait) === "已开常规");
  const counts = active(shownBoard);
  const name = (id: string) => boardData.units.find(unit => unit.id === id)?.name ?? id;
  const diff = (a: Pick<Team, "pieces">, b: Pick<Team, "pieces">) => {
    const remaining = b.pieces.map(piece => piece.unitId);
    return a.pieces.flatMap(piece => {
      const index = remaining.indexOf(piece.unitId);
      if (index === -1) return [piece];
      remaining.splice(index, 1);
      return [];
    });
  };
  const nextAdded = nextBoard ? diff(nextBoard, team) : [];
  const nextRemoved = nextBoard ? diff(team, nextBoard) : [];
  const earlierPhase = boardPhaseIndex > 0
    ? phaseSteps?.slice(0, boardPhaseIndex).findLast(step => step.team && step.team.id !== team.id &&
      (!oceanBoards || step.team.id !== oceanGravesUnlockBoardId))
    : undefined;
  const visited = teams.find(entry => entry.id === previousTeam);
  const prev = earlierPhase?.team ?? (boardPhaseIndex < 0 ? visited : undefined)
    ?? (kind === "变阵" || kind === "上限" ? primary : undefined);
  const comparisonFrom = prev && (earlierPhase?.label ?? (prev.id === primary.id ? "主阵" : guideBoardName(prev)));
  const comparisonTo = phaseSteps?.[boardPhaseIndex]?.label ?? guideBoardName(team);
  const comparisonBoard = showPlayerBoard ? shownBoard : team;
  const changed = prev ? Array.from({ length: 28 }, (_, i) => i).filter(pos => comparisonBoard.pieces.find(p => p.position === pos)?.unitId !== prev.pieces.find(p => p.position === pos)?.unitId) : [];
  const added = prev ? diff(comparisonBoard, prev) : [];
  const removed = prev ? diff(prev, comparisonBoard) : [];
  const previousTraits = prev ? active(prev) : [];
  const changedTraits = prev ? [...counts, ...previousTraits.filter(old => !counts.some(trait => trait.id === old.id))]
    .flatMap(trait => {
      const before = previousTraits.find(old => old.id === trait.id)?.level ?? 0;
      const after = counts.find(next => next.id === trait.id)?.level ?? 0;
      return before === after ? [] : [{ trait, before, after }];
    }) : [];
  const nextRoster = (nextAdded.length || nextRemoved.length) ? <div className="guide-next-roster">
    {!!nextAdded.length && <span><b>上</b> {nextAdded.map(piece => name(piece.unitId)).join("、")}</span>}
    {!!nextRemoved.length && <span><b>下</b> {nextRemoved.map(piece => name(piece.unitId)).join("、")}</span>}
  </div> : null;
  const region = section.generatedRegions?.[team.id];
  const picture = region && !section.reroll?.corrected.includes(team.id)
    ? blocks.find(block => block.id === region.imageId)
    : undefined;
  const piece = shownBoard.pieces.find(entry => entry.instanceId === selectedPiece);
  const unit = piece && boardData.units.find(entry => entry.id === piece.unitId);
  const shownRoles = showFlex && flexPreview
    ? notes.roles.map(role => ({ ...role, units: role.units.map(id => id === flexPreview.outgoing.id ? flexPreview.incoming.id : id) }))
    : mainBoardActive ? notes.roles : [];
  const mobileCoreRoles = shownRoles.filter(role => role.label === "主C" || role.label === "主坦")
    .map(role => ({ ...role, units: role.units.filter(id => shownBoard.pieces.some(piece => piece.unitId === id)) }))
    .filter(role => role.units.length > 0);
  const role = unit ? shownRoles.find(entry => entry.units.includes(unit.id)) : undefined;
  const pieceNote = role?.text && unit && (detailView || augment?.unitId === unit.id)
    ? compactUtilityCopy(role.text, unit.id, shownBoard, boardData)
    : role?.text;
  function pickTeam(next: Team, view?: MatchStatsView) {
    setRouteNote("");
    if (next.id === team.id) return;
    // Switches below the board need a reading anchor. Stats tabs manage their own focus.
    if (!view && !ownerEditor.enabled && (stageHeading.current?.getBoundingClientRect().bottom ?? 0) < 0) {
      returnToStage.current = true;
    }
    setSelectedStage(undefined); setSelectedFlex(undefined);
    setPrevious(team.id); setTeam(next.id); setPiece(""); setStage(false); setZoomed(false); setSampleView(view);
    if (publicationId) window.history.pushState(window.history.state, "", canonicalGuidePath(section, next.id, {
      from: returnTo || undefined, ownerEdit: ownerEditor.editing ? "1" : undefined,
    }));
  }
  function selectPiece(id: string, trigger?: HTMLButtonElement) {
    if (!id) { closePiece(); return; }
    if (trigger) pieceOrigin.current = { trigger, top: trigger.getBoundingClientRect().top };
    setPiece(id);
  }
  function selectSampleTeam(next: Team, view: MatchStatsView) {
    pickTeam(next, view);
    requestAnimationFrame(() => {
      const activeTab = document.getElementById(sampleId)?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
      activeTab?.focus({ preventScroll: true });
      activeTab?.scrollIntoView({ block: "nearest" });
    });
  }
  function pickStage(stage: BoardStage) {
    setSelectedStage(stage); setSelectedFlex(undefined); setPiece(""); setZoomed(false);
    if (publicationId) window.history.pushState(window.history.state, "", boardViewLink(stage));
  }
  function toggleFlex() {
    const flex = showFlex ? undefined : flexPreview?.id;
    setSelectedFlex(flex); setPiece(""); setZoomed(false);
    if (publicationId) window.history.replaceState(window.history.state, "", boardViewLink(activeStage, flex));
  }
  const shownLevel = mainBoardActive ? boardLevel(section, team) : boardPopulation(officialBoard);
  const formation = guideStrategyLabel(section, team, data, primary)?.match(/^(\d+)级成型$/)?.[1];
  const parentId = section.reroll?.stages.find(stage => stage.teamId === team.id && stage.boardRole === "stage")?.parentTeamId;
  const stageParent = displayedSystemBoards.find(board => board.id === parentId);
  const capKind = stageParent ? guideBoardKind(section, team, stageParent) : kind;
  const hasHigherPhase = boardPhaseIndex >= 0 && phaseSteps?.slice(boardPhaseIndex + 1)
    .some(step => step.team && boardLevel(section, step.team) > shownLevel);
  const cap = mainBoardActive && !swapIds.has(team.id) && !hasHigherPhase && (reviewedPhases ? reviewedPhases.at(-1)?.team.id === team.id
    : capKind === "上限" || currentPhase?.label.endsWith("级上限") ||
      (kind === "主阵" && formation && shownLevel > Number(formation)));
  const levelDiffersFromPopulation = mainBoardActive && shownLevel !== boardPopulation(team);
  const boardTitle = shownLevel + (cap ? "级上限棋盘" : levelDiffersFromPopulation ? "级棋盘" : " 人口棋盘");
  const selectedBoardLabel = mainBoardActive ? guideBoardName(team) : stageLabels[activeStage];
  const zoomTitle = showFlex && flexPreview ? `${selectedBoardLabel} · ${flexPreview.incoming.name}替${flexPreview.outgoing.name}` : selectedBoardLabel;
  const intro = passages[0]?.source === introText.trim() ? passages[0] : undefined;
  const phaseAdvice = passages.find(passage => passage !== intro && passage.brief && passage.text);
  const opening = intro?.brief && intro.text ? intro : undefined;
  const inStage = kind === "过渡";
  const openingUnderBoard = !simpleStages && (section.reroll || inStage || !!currentChoice);
  const stageCopy = [openingUnderBoard ? opening : undefined, phaseAdvice].filter(entry => entry !== undefined);
  const openingLine = mainBoardActive && !openingUnderBoard && opening && <p className="guide-opening" id={opening.blockId ? "note-" + opening.blockId : undefined}>{displayTraitNames(opening.text)}</p>;
  const tempoPassages = detailView && mainBoardActive ? passages.filter(passage => !passage.linked) : [];
  const mainSystem = variantDisplay?.main;
  const firstMainBoard = mainSystem?.sectionId === section.id
    ? teams.filter(board => mainSystem.boardIds.includes(board.id))
      .sort((a, b) => boardLevel(section, a) - boardLevel(section, b))[0] : undefined;
  const quickEntry = !isVariantSystem && boardPhaseIndex <= 0 ? guideActionSummary(authoredOpening ?? entry, 60) : "";
  const boardSummary = guideActionSummary(authoredNotes ?? (team.notes || currentPhase?.text || currentChoice?.text));
  // A board note can include one more short sentence in the published guide.
  // Keep that condition with the action when moving it out of the sidebar.
  const matchingPassage = boardSummary && tempoPassages.find(passage => passage.text.startsWith(boardSummary));
  const quickAction = matchingPassage && matchingPassage.brief ? matchingPassage.text : boardSummary;
  const quickNext = nextBoard && guideActionSummary(nextBoard.ownerNotes ?? (nextBoard.notes || nextPhase?.text), 60);
  const nextAlternative = quickNext && /没来|未到|没到|可用|替代|替换|过渡/.test(quickNext) ? quickNext : "";
  const briefActive = detailView && mainBoardActive && !showFlex && !ownerEditor.editing;
  const showBoardAction = briefActive && quickAction && quickAction !== quickEntry &&
    !tempoPassages.some(passage => passage.text.includes(quickAction) && passage.text !== quickAction);
  const editCopy = ownerEditor.canEditCopy && <OwnerInlineEdit label="编辑攻略文案" onClick={() => ownerEditor.open("copy")} />;
  const nextStage = authoredStages[authoredStages.indexOf(activeStage) + 1];
  const nextSimpleBoard = simpleStages ? simpleBoards[simpleBoards.indexOf(team) + 1] : undefined;
  const nextTeam = nextBoard ?? nextSimpleBoard;
  const nextSetup = nextStage ? readTeamStage(team, nextStage) : mainBoardActive ? nextTeam : undefined;
  const nextLabel = nextStage ? stageLabels[nextStage] : mainBoardActive ? nextPhase?.label ?? (nextSimpleBoard && guideBoardName(nextSimpleBoard)) : undefined;
  const rosterChanges = detailView && nextSetup ? [
    { label: "上场", pieces: diff(nextSetup, shownBoard) },
    { label: "下场", pieces: diff(shownBoard, nextSetup) },
  ].filter(change => change.pieces.length > 0) : [];
  const nextStageCard = detailView && nextLabel && <div className="guide-next-stage">
    <div className="guide-next-stage-roster">
      <strong>下一阶段</strong>
      {rosterChanges.map(({ label, pieces }) =>
        <ul key={label} aria-label={label}>{pieces.map(piece => {
          const unit = boardData.units.find(unit => unit.id === piece.unitId);
          return <li key={piece.instanceId}><span>{label === "上场" ? "+" : "−"}</span>
            {unit?.image && <Image className={"cost-" + unit.cost} src={unit.image} width={26} height={26} alt="" unoptimized />}
            {unit?.name ?? piece.unitId}
          </li>;
        })}</ul>)}
    </div>
    <button type="button" aria-label={"切换到" + nextLabel} onClick={() => {
      if (nextStage) {
        returnToStage.current = true;
        pickStage(nextStage);
      } else if (nextTeam) pickTeam(nextTeam);
      else setRouteNote(nextLabel);
    }}>{nextLabel} <ArrowRight size={15} aria-hidden /></button>
  </div>;
  function stepLabel(label: string, index: number, detail?: string) {
    const namedLevel = label.match(stageNameParts);
    return <>{!/^[一二三四五六七八九十\d]+(?:级|人口)/.test(label) && <span className="guide-step-number" aria-hidden>{index + 1}</span>}
      <span className="guide-step-label">{namedLevel
        ? <><span className="guide-step-level">{namedLevel[1] + namedLevel[2]}<span> · </span></span>{namedLevel[3]}</>
        : label}{detail && <small>{detail}</small>}</span></>;
  }
  function currentStep(step: (typeof linkedPhases)[number]) {
    return routeNote || !step.team ? currentPhase?.label === step.label : step.team.id === team.id;
  }
  function phaseButton(step: (typeof linkedPhases)[number]) {
    const detail = "detail" in step && typeof step.detail === "string" ? step.detail : undefined;
    const fullLabel = step.team?.id === team.id && publicBoardName ? publicBoardName : step.label;
    const label = compactChoices ? fullLabel.replace(/ · .*$/, "") : fullLabel;
    return <button type="button" key={step.team?.id ?? step.label} aria-label={compactChoices ? step.label : undefined}
      aria-pressed={currentStep(step)}
      onClick={() => step.team ? pickTeam(step.team) : setRouteNote(step.label)}>
      {detailView && !commonPhases.includes(step) ? <span className="guide-step-label">{label}{detail && <small>{detail}</small>}</span>
        : detailView ? stepLabel(label, commonPhases.indexOf(step), detail)
        : reviewedPhases ? <><strong>{step.label}</strong>{detail && <small>{detail}</small>}</> : label}
    </button>;
  }
  const phaseControls = !!firstPhases.length && <div className="stage-options guide-phases" role="group" aria-label="运营阶段">
    {firstPhases.map(phaseButton)}
  </div>;
  const simpleStageControls = simpleStages && <nav className="stage-options guide-phases guide-simple-stages" aria-label="棋盘阶段">
    {simpleBoards.map((board, index) => <button type="button" key={board.id} aria-pressed={board.id === team.id} onClick={() => pickTeam(board)}>
      {detailView ? stepLabel(guideBoardName(board), index) : guideBoardName(board)}
    </button>)}
  </nav>;
  const authoredStageControls = authoredStages.length > 1 && <div className="stage-options guide-phases" role="group" aria-label="棋盘阶段">
    {authoredStages.map((stage, index) => <button key={stage} type="button" aria-pressed={activeStage === stage} onClick={() => pickStage(stage)}>
      {detailView ? stepLabel(stageLabels[stage], index) : stageLabels[stage]}
    </button>)}
  </div>;
  const familyControls = !detailView && !!otherSiblings?.length && <details className="guide-family-fold"><summary>同套变种（{otherSiblings.length}）</summary>
    <ul className="guide-variant-links poster-variant-links">{otherSiblings.map(v => <li key={v.teamId}><a href={guideLink(v.sectionId, v.teamId, returnTo)}
      onClick={e => { const next = teams.find(t => t.id === v.teamId); if (next) { e.preventDefault(); pickTeam(next); } }}>
      <span>{v.title}{v.change && <small className="poster-change">{v.change}</small>}</span></a></li>)}</ul></details>;
  function optionStats(stat: ReturnType<typeof guideSystemSample>, scope?: string, source?: string, countOnly = false) {
    return <span className="guide-variant-option-stats" title={source}>
      {(!countOnly || scope) && <span className="guide-variant-mean-line">{scope && <small>{scope}</small>}
        {!countOnly && <strong data-tone={stat.tone} aria-label={stat.mean === "—" ? undefined : `均名 ${stat.mean}`}>{stat.mean}</strong>}
      </span>}
      <small>{stat.sample}</small>
    </span>;
  }
  function renderVariantStrip() {
    if (backup || !variantDisplay || variantDisplay.ordered.length < 2) return null;
    const { main: mainSystem, ordered: rankedSystems } = variantDisplay;
    const parent = section.variantOf && !section.ownerPrimaryTeamId && !ownerEditor.editing
      ? rankedSystems.find(system => system.sectionId === section.variantOf) : undefined;
    const options = rankedSystems.map(system => {
      const board = system.sectionId === section.id ? teams.find(option => option.id === system.teamId) : undefined;
      const current = system === currentSystem;
      const swap = !current && board ? boardRosterChange(systemEntry ?? team, board, data) : undefined;
      // Four or more swapped units make a different lineup; its title already names the carry and trait.
      const distant = !!swap && Math.max(swap.add.length, swap.drop.length) >= 4;
      const change = distant ? undefined : swap?.describe(3) || system.change;
      const family = system.preferredCore ? undefined : system.stat;
      const core = system.preferredCore ?? (!family && !heroGuide ? system.approvedCore?.sample ?? system.variantCore ??
        (board && guideCorePlacement(section, teams.filter(option => system.boardIds.includes(option.id)), board.id, { boundOnly: true })) : undefined);
      return { system, board, current, change, fullChange: distant ? undefined : swap?.describe() || system.change, core, family };
    });
    const mixed = options.some(option => option.family) && options.some(option => !option.family);
    const currentKey = currentSystem && currentSystem.sectionId + ":" + currentSystem.teamId;
    return <nav className="guide-variant-strip" aria-label="同套变种" data-count={options.length} data-mobile-open={variantOpen}
      data-owner-edit={canPublishPage && ownerEditor.editing || undefined}>
      <div className="guide-variant-strip-head">
        <h3>同套变种（{options.length}）</h3>
      </div>
      <button ref={variantTrigger} className="guide-mobile-variant-toggle" type="button" aria-expanded={variantOpen}
        aria-controls={variantOptionsId} onClick={() => setVariantOpen(open => !open)}>
        <span><small>当前变种</small><strong>{currentSystem?.title ?? selectedBoardLabel}</strong></span>
        <span>换变种 <ChevronDown size={16} aria-hidden /></span>
      </button>
      <GuideVariantList id={variantOptionsId} overflow={options.length > 4} currentKey={currentKey}>{options.map(({ system, board, current, change, fullChange, core, family }, index) => {
        const sample = guideSystemSample(family ?? core);
        const source = family ? `${family.sourceName} · ${familyStats.patch}`
          : core && [core.patch, core.sampleScope].filter(Boolean).join(" · ");
        const scope = system.preferredCore ? "体系均名" : core ? (placementEvidenceKind(core) === "lineup" ? "名单共现" : "核心均名")
          : family && mixed ? "体系均名" : undefined;
        const variantCondition = (family ?? core)?.mean === undefined && board && system !== mainSystem
          ? guideActionSummary(board.ownerNotes ?? board.notes, 54) : "";
        const groupStart = mixed && index > 0 && Boolean(family) !== Boolean(options[index - 1].family);
        const contents = <>
          <span className="guide-variant-option-copy">
            <strong>{system.title}</strong>
            {system === (parent ?? mainSystem) && <small className="guide-variant-kind">主线</small>}
            {current && <small className="guide-variant-current">当前</small>}
            {change && <small className="guide-variant-change" title={fullChange}>{change}</small>}
            {variantCondition && <small className="guide-variant-condition">{displayTraitNames(variantCondition)}</small>}
          </span>
          {current && team.pilotApplied && team.publishedRosterNeedsReview
            ? <small>{team.pilotApplied.summary ?? "战绩待更新"}</small> : (!launchStats || family || core) && optionStats(sample, scope, source)}
        </>;
        const promote = canPublishPage && ownerEditor.editing && ownerEditor.working && board && system !== mainSystem &&
          (guidePrimaryOption(section, board.id) ?? system.boardIds.map(id => guidePrimaryOption(section, id)).find(Boolean));
        return <li key={system.sectionId + ":" + system.teamId} data-current={current || undefined}
          data-group-start={groupStart || undefined}>{board
          ? <button type="button" className="guide-variant-option" aria-pressed={current} onClick={() => {
            pickTeam(board);
            if (variantOpen) {
              setVariantOpen(false);
              variantTrigger.current?.focus({ preventScroll: true });
            }
          }}>{contents}</button>
          : <a className="guide-variant-option" href={guideLink(system.sectionId, system.teamId, returnTo)}>{contents}</a>}
          {promote && <button type="button" className="guide-variant-promote"
            aria-label={`设为主线 · ${system.title}`} disabled={ownerEditor.busy || ownerEditor.conflict}
            onClick={() => ownerEditor.change({ primaryTeamId: promote.id })}>设为主线</button>}
        </li>;
      })}</GuideVariantList>
    </nav>;
  }
  const sameLevelBoardIds = new Set(sameLevelSwaps.flatMap(({ board, parent }) => [parent.id, board.id]));
  const allPromotionRows = detailView && currentSystem ? guidePromotionRows(displayedSystemBoards, board => {
    const enhanced = heroGuide ? teamPlacement(board, section, "augment") : undefined;
    if (enhanced?.games && enhanced.conditions?.kind !== "core") return enhanced;
    return [
      teamPlacement(board, section, "promotion"),
      teamPlacement(board, section, "fixed", { includeEmpty: heroGuide }),
    ];
  }, placementBatch, { section, sameLevelBoardIds, swapsOnly: preferCoreComparison }) : [];
  const promotionRows = launchStats ? allPromotionRows.filter(row => row.mean !== undefined) : allPromotionRows;
  const showPromotionComparison = allPromotionRows.length >= 2 && promotionRows.some(row => row.games);
  function renderPromotionComparison() {
    if (!currentSystem) return null;
    const visibleIds = new Set(showPromotionComparison ? promotionRows.map(row => row.board.id) : []);
    const fallbackChoices = [...new Set(sameLevelSwaps.filter(({ board, parent }) =>
      !visibleIds.has(board.id) || !visibleIds.has(parent.id)).flatMap(({ board, parent }) => [parent, board]))];
    const comparisonLabel = preferCoreComparison ? "同级换卡" : "上人口与补卡对照";
    const heading = <>
      <h3>{comparisonLabel}</h3>
      {!heroGuide && !preferCoreComparison && <p>只比较同人口的均名。</p>}
      {promotionRows.some(row => row.mixed) && <p>同级样本暂不可比，按棋盘顺序展示。</p>}
    </>;
    const choices = substitutes && visibleIds.has(substitutes.parent.id) &&
      substitutes.alternatives.every(board => visibleIds.has(board.id)) ? substitutes : undefined;
    const regular = choices ? promotionRows.filter(row => !choices.alternatives.includes(row.board)) : promotionRows;
    const situational = choices ? promotionRows.filter(row => choices.alternatives.includes(row.board)) : [];
    function renderLevels(promotionRows: typeof allPromotionRows) {
      const levels = [...new Set(promotionRows.map(row => row.level))].sort((a, b) =>
        Number(b === shownLevel) - Number(a === shownLevel) || a - b);
      return levels.map(population => <div className="guide-finish-group" key={population}>
        {levels.length > 1 && <h4>{population} 级结算{population === shownLevel && " · 当前人口"}</h4>}
        <ul role="list">{promotionRows.filter(row => row.level === population).map(({ board, level, label, stat, scope, basis, source, games, mean, note }) => {
        const current = mainBoardActive && !showFlex && board.id === team.id;
        const rowLabel = swapIds.has(board.id) ? level + "级换卡" : preferCoreComparison ? level + "级原盘" : label;
        const fullName = board.ownerBoardTitle || guideBoardName(board);
        const shortName = board.ownerBoardTitle || boardDetailName(fullName, level) || fullName;
        return <li key={board.id}>
          <button type="button" className="guide-variant-option" aria-pressed={current}
            onClick={() => {
              if (board.id !== team.id) pickTeam(board);
              else if (showFlex) toggleFlex();
              else if (!mainBoardActive) pickStage(mainStage);
            }}>
            <span className="guide-variant-option-copy">
              {(levels.length === 1 || swapIds.has(board.id) || preferCoreComparison) && <small className="guide-promotion-level">{rowLabel}</small>}
              <strong title={shortName !== fullName ? fullName : undefined}>{shortName}</strong>{current && <small className="guide-variant-current">当前</small>}
              {note && <small className="guide-promotion-note">{note}</small>}
            </span>
            {optionStats(stat, scope ?? basis, source, games !== undefined && mean === undefined)}
          </button>
        </li>;
        })}</ul>
      </div>);
    }
    const comparison = showPromotionComparison && <section className="guide-promotion-comparison" aria-label={comparisonLabel}>
      {heading}
      {renderLevels(regular)}
      {choices && <details className="guide-conditional" key={choices.parent.id}
        open={choices.alternatives.some(board => board.id === team.id) || undefined}>
        <summary>{boardLevel(section, choices.parent)} 级 · {choices.prompt}</summary>
        {renderLevels(situational)}
      </details>}
    </section>;
    return <>
      {comparison}
      {fallbackChoices.length > 0 && <div className="guide-flex-slot" role="group" aria-label="同级换卡">
        <strong className="guide-flex-label">同级换卡</strong>
        {fallbackChoices.map(option => <button key={option.id} type="button"
          aria-pressed={option.id === team.id} onClick={() => pickTeam(option)}>{guideBoardName(option)}</button>)}
      </div>}
    </>;
  }
  const conditionSource = sharedConditionBoard(section, teams) ?? primary;
  const conditionContext = {
    boardRows: equipmentConditions?.boardRows.map(row => conditionFromReader(row, equipmentConditions.wearer)) ?? [],
    guideRows: equipmentConditions?.sharedRows.map(row => conditionFromReader(row)) ?? [],
    source: { teamId: conditionSource.id, title: guideBoardName(conditionSource), href: guideLink(section, conditionSource.id, returnTo) + "#" + guideConditionsAnchor },
    reference: referenceConditions && { title: referenceConditions.label,
      href: guideLink(section, referenceConditions.board.id, returnTo) + "#" + guideConditionsAnchor,
      rows: referenceConditions.rows.map(row => conditionFromReader(row, referenceConditions.wearer)) },
  };
  const conditionEditor = canEditTarget && ownerEditor.editing && canPublishPage && sourceGuide && <GuideEditorLink team={officialBoard} title={editorTitle} href={sourceGuide.href}
    sourceGuide={sourceGuide} owner conditions
    conditionContext={conditionContext}
    target={{ publicationId, sectionId: section.id, teamId: team.id }} />;
  const hasUnlockTarget = (pieces: Team["pieces"]) => pieces.some(piece =>
    [piece.unitId, piece.alternate?.unitId].some(id => id === "smeech" || id === "sona"));
  let smeechHref: string | undefined;
  if (currentEdition && detailView && (hasUnlockTarget(shownBoard.pieces) || teams.some(board =>
    hasUnlockTarget(board.pieces) || Object.values(board.stages ?? {}).some(stage => hasUnlockTarget(stage.pieces))
  ))) {
    const rosterIds = new Set(shownBoard.pieces.map(piece => piece.unitId));
    const coreIds = shownRoles.filter(role => /^(主坦|主C|主输出)$/.test(role.label)).flatMap(role => role.units)
      .filter(id => rosterIds.has(id));
    const equippedIds = shownBoard.pieces.filter(piece => piece.items.length >= 2).map(piece => piece.unitId);
    const core = smeechGuideHand([...coreIds, ...equippedIds], season.units);
    const hand = core.length ? core : smeechGuideHand(
      [...rosterIds].sort((a, b) => (unitMap.get(b)?.cost ?? 0) - (unitMap.get(a)?.cost ?? 0)), season.units,
    ).slice(0, 3);
    smeechHref = smeechUnlockPath({ hand });
  }
  const editOriginal = canPublishPage && canEditTarget && !ownerEditor.previewing && sourceGuide;
  const readerTools = <>
    <button type="button" className="guide-zoom-trigger guide-board-zoom" aria-label="放大棋盘" title="放大棋盘" aria-haspopup="dialog" onClick={() => setZoomed(true)}>
      <Maximize2 size={16} aria-hidden />{detailView && <span>放大棋盘</span>}
    </button>
    <button type="button" className="guide-zoom-trigger guide-board-poster" aria-label="阵容一图流" aria-haspopup="dialog" onClick={() => setShowPoster(true)}>
      <ImageDown size={16} aria-hidden /><span>一图流</span>
    </button>
    {detailView && publicationId && currentEdition && mainBoardActive && !team.guideOnly && !archived &&
      !showFlex && !showPlayerBoard && !ownerEditor.enabled &&
      <button className="guide-zoom-trigger guide-compare-action" type="button" aria-haspopup="dialog" onClick={() => setComparing(true)}>
        <Columns2 size={16} aria-hidden /><span>对比当前盘</span>
      </button>}
    {smeechHref && <a className="guide-zoom-trigger guide-smeech-link" href={smeechHref}>史密奇解锁 <ArrowUpRight size={14} aria-hidden /></a>}
  </>;
  const copyBoard = sourceGuide && currentEdition && !ownerEditor.enabled &&
    <GuideEditorLink team={leftLayout ? shownBoard : officialBoard} title={editorTitle} href={sourceGuide.href}
      playerTeam={showPlayerBoard ? localTeam : undefined} sourceGuide={sourceGuide} owner={!!cloudWriter} secondary={!!editOriginal}
      sharedConditions={conditionContext.guideRows} focusUnit={shownRoles.find(role => role.label === "主C")?.units[0]} />;
  const boardActions = <div className="guide-board-actions" data-owner={cloudWriter || undefined}>
    {cloudWriter && detailView ? <details className="guide-owner-menu" onKeyDown={event => {
      if (event.key === "Escape") {
        event.currentTarget.open = false;
        event.currentTarget.querySelector("summary")?.focus();
      }
    }} onBlur={event => {
      if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
    }}>
      <summary className="guide-zoom-trigger" aria-label="更多棋盘操作">棋盘工具<ChevronDown size={15} aria-hidden /></summary>
      <div className="guide-owner-menu-panel" onClick={event => {
        if (event.target instanceof Element && !event.target.closest(".guide-editor-action")) {
          event.currentTarget.closest("details")?.removeAttribute("open");
        }
      }}>
        {readerTools}
        {editOriginal && copyBoard}
      </div>
    </details> : readerTools}
    {detailView && currentEdition && sourceGuide && !archived && !ownerEditor.enabled &&
      <GuideEditorLink duel team={shownBoard} title={editorTitle}
        href={sourceGuide.href} sourceGuide={sourceGuide} owner={!!cloudWriter} />}
    {editOriginal && <GuideEditorLink team={team} title={editorTitle} href={editOriginal.href}
      sourceGuide={editOriginal} conditionContext={conditionContext} owner
      focusUnit={shownRoles.find(role => role.label === "主C")?.units[0]} target={{ publicationId: publicationId!, sectionId: section.id, teamId: team.id }} />}
    {cloudWriter && publicationId && currentEdition && (!mainBoardActive || showFlex) &&
      <button type="button" className="guide-zoom-trigger guide-editor-link" onClick={() => { pickStage(mainStage); ownerEditor.toggle(); }}>返回原盘编辑</button>}
    {(!editOriginal || !detailView) && copyBoard}
    {canEditPositions && <GuideBoardPositionEditor key={team.id} publicationId={publicationId!}
      sectionId={section.id} teamId={team.id} title={editorTitle} href={guideHref!} />}
    {cloudWriter && !publicationId && mainBoardActive && !section.reroll?.added.includes(team.id) &&
      <a className="guide-zoom-trigger" href={editorLink(team.id)}>修改原阵容</a>}
  </div>;
  const strategy = detailView && !guidePlaystyle(section, team) ? guideFacets(section, team, data) : undefined;
  const style = strategy?.styleLabel ?? strategy?.style;
  const overviewClusterId = detailView && !heroGuide ? nativeOverview?.clusterId : undefined;
  const matchEvidence = showMatchStats ? guideMatchEvidence({
    team, teams: displayedSystemBoards, section, edition: data.id, augmentName: augment?.name, heroGuide, familyRows,
    overviewClusterId, includeDetailOnly: detailView,
  }) : undefined;
  const rating = matchEvidence?.selected.rating;
  const compactFixed = detailView && !heroGuide && !oceanBoards && !preferCoreComparison && !!rating?.games &&
    matchEvidence?.populatedViews.length === 1 && !matchEvidence.selected.formation;
  const fixedPlacementShown = compactFixed && showPromotionComparison && promotionRows.some(row =>
    row.board.id === team.id && row.mean !== undefined && row.sampleUrl === rating.url && row.games === rating.games);
  const matchStats = compactFixed ? <GuideFixedMatchSummary rating={rating} team={team} sectionId={section.id} edition={data.id}
    showPlacement={!fixedPlacementShown} /> :
    matchEvidence && (matchEvidence.populatedViews.length > 0 || !launchStats && overviewClusterId === undefined) &&
    <GuideMatchStats key={team.id} id={sampleId} team={team} teams={displayedSystemBoards} section={section}
      stage={inStage && !fixedStatsOnly} edition={data.id} heroGuide={heroGuide} evidence={matchEvidence}
      view={sampleView} onSelectView={setSampleView} onPickTeam={selectSampleTeam} />;
  const starComparisons = overview && mean !== undefined && !heroGuide && !fixedStatsOnly &&
    !archived && !team.publishedRosterNeedsReview && managedStageStats === undefined
    ? guideStarComparisons(section, currentSystem && !swapCore ? displayedSystemBoards : [team], data.id) : [];
  const overviewMeanLabel = settlements.length ? meanLabel : features.length || systemCore || (starComparisons.length && nativeOverview)
    ? "体系均名" : starComparisons.length ? meanLabel : "平均名次";
  const sampleAnchorAtOverview = compactFixed || overviewClusterId !== undefined && !matchStats;
  const linkToOverview = placement?.systemSample || starComparisons.length > 0;
  const overviewAnchor = linkToOverview ? sampleId + "-system" : sampleAnchorAtOverview ? sampleId : undefined;
  const localStatsLink = !!matchStats || !!overviewAnchor;
  const headerTools = <>
    {style && <span className="guide-playstyle-tag" title="打法">{style}</span>}
    {overview && mean !== undefined ?
      <a className="guide-title-mean" data-tone={tone} href={localStatsLink ? "#" + (overviewAnchor ?? sampleId) : overview.url}
        onClick={matchStats && !linkToOverview ? openMatchStats : undefined} target={localStatsLink ? undefined : "_blank"}
        rel={localStatsLink ? undefined : "noreferrer"} title={scope + " · " + patch}>
        {meanLabel} <strong>{mean.toFixed(2)}</strong>
      </a> : performance}
    {boardActions}
    <OwnerEditFlag editor={ownerEditor} caption="编辑攻略" />
  </>;
  const stageComparison = mainBoardActive && !showFlex && comparisonFrom && !!(added.length || removed.length || changedTraits.length) &&
    <div className="guide-board-changes" role="group" aria-label={comparisonFrom + "到" + comparisonTo + "的换人和羁绊"}>
      <span className="guide-board-change-from" title={comparisonFrom}>较{prev && boardLevel(section, prev) !== boardLevel(section, team)
        ? comparisonFrom.split(" · ")[0] : comparisonFrom}</span>
      {([["上场", added], ["下场", removed]] as const).map(([label, pieces]) => pieces.length > 0 &&
        <div className="guide-board-change-units" key={label}>
          <b>{label}</b>{pieces.map(piece => {
            const character = boardData.units.find(unit => unit.id === piece.unitId);
            return <span key={piece.instanceId}>
              {character?.image && <Image src={character.image} alt="" width={22} height={22} unoptimized />}
              {name(piece.unitId)}
            </span>;
          })}
        </div>)}
      {changedTraits.map(({ trait, before, after }) => {
        const suffix = trait.countMode === "stars" ? "星" : "";
        return <span className="guide-board-change-trait" key={trait.id}>{trait.name} <b>{before && after
          ? `${before}${suffix} → ${after}${suffix}` : after ? `开 ${after}${suffix}` : "关闭"}</b></span>;
      })}
    </div>;
  const conditions = <>
    {equipmentConditions && <GuideEquipmentConditions conditions={equipmentConditions} guideHref={guideHref} editor={conditionEditor}
      sample={equipmentConditions.board?.id === activeConditionSample?.teamId ? activeConditionSample : undefined} />}
    {referenceConditions && <GuideEquipmentConditions conditions={referenceConditions} guideHref={guideHref}
      anchored={!equipmentConditions} onViewBoard={() => pickTeam(referenceConditions.board)}
      sample={referenceConditions.board.id === activeConditionSample?.teamId ? activeConditionSample : undefined} />}
    {!equipmentConditions && conditionEditor && <div className="owner-page-anchor"><h3>定阵条件</h3>{conditionEditor}</div>}
  </>;
  const preferredBlocks = boardFields?.blocks ?? team.ownerBlocks;
  const orderedBlocks = preferredBlocks?.some((id, index) => id !== guideContentBlocks[index]) ? preferredBlocks : undefined;
  const hasConditions = !!(equipmentConditions || referenceConditions || conditionEditor);
  const stageCredit = mainBoardActive && !showFlex ? guideStageCredit(section, team.id) : undefined;
  const unlockExample = detailView && mainBoardActive && !independentRoute
    ? ownerFields?.unlockExample !== undefined ? ownerFields.unlockExample : section.unlockExample : undefined;
  const tempo = (tempoPassages.length > 0 || unlockExample || stageCredit || mainBoardActive && (!!advice || !!notes.starHint) || !orderedBlocks && hasConditions || ownerEditor.canEditCopy && !showBoardAction) &&
    <section className="guide-tempo-card" aria-label="节奏与解锁要点">
      {ownerEditor.canEditCopy ? <div className="owner-page-anchor" data-owner-selected={ownerEditor.active?.kind === "copy" || undefined}>
        <h3>节奏与解锁要点</h3>{!showBoardAction && editCopy}
        {ownerEditor.editing && canPublishPage && <OwnerInlineEdit label="编辑解锁组别" caption="解锁组别" onClick={() => ownerEditor.open("unlockExample")} />}
      </div> : <h3>节奏与解锁要点</h3>}
      {tempoPassages.map(passage => <p key={passage.source}
        data-in-brief={briefActive && (passage.text === quickEntry || passage.text === quickAction) || undefined}
        data-by-board={showBoardAction && passage.text === quickAction || undefined}
        id={passage.blockId ? "note-" + passage.blockId : undefined}>
        {passage.source === entry && <span className="guide-tempo-tag">进场</span>}{displayTraitNames(passage.text)}
      </p>)}
      {unlockExample && (section.id === GUIDE_SECTION_IDS.qiyanaEvelynn
        ? <QiyanaMedleys example={unlockExample} />
        : <section className="guide-unlock-example" aria-label={unlockExample.title}>
        <h4>{unlockExample.title}</h4>
        {unlockExample.lineups.map(({ label, unitIds }, index) => <ul key={index} role="list" aria-label={label}>
          {unitIds.map(id => {
            const unit = unitMap.get(id);
            return unit && <li key={id}>
              <img className={"guide-piece-portrait cost-" + unit.cost} src={unit.image}
                width={38} height={38} loading="lazy" decoding="async" alt={unit.name} title={unit.name} />
            </li>;
          })}
        </ul>)}
      </section>)}
      {mainBoardActive && notes.starHint && <p className="star-hint">{notes.starHint}</p>}
      {mainBoardActive && advice && <p className="guide-patch-advice">
        <a className="guide-tempo-tag" href={advice.href}>{advice.label}</a>{displayTraitNames(advice.note)}
      </p>}
      {stageCredit && <p>{stageCredit.label}<a href={stageCredit.href} target="_blank" rel="noreferrer"><strong>{stageCredit.name}</strong></a></p>}
      {!orderedBlocks && conditions}
    </section>;
  const stats = (overview || matchStats) && <section className="guide-overview-card" id={overviewAnchor} aria-label="对局表现">
    {overview && <>
      <div className="guide-overview-head">
        <h3>对局表现快览</h3>
        <a href={overview.url} target="_blank" rel="noreferrer"
          title={[scope, placement?.systemSample && placement.sampleScope].filter(Boolean).join(" · ")}>MetaTFT · {patch} ↗</a>
      </div>
      {mean !== undefined && <dl className="guide-overview-metrics">
        <div><dt>{overviewMeanLabel}</dt><dd data-tone={tone}>{mean.toFixed(2)} <GuideFeatureBadges features={features} /></dd></div>
        <div><dt>前四率</dt><dd>{topFour ?? "—"}</dd></div>
        <div><dt>登顶率</dt><dd>{win ?? "—"}</dd></div>
      </dl>}
      <p className="guide-overview-source">
        {showPlayerBoard && "官方原盘 · "}{(preferCoreComparison || placement?.systemSample) && placement?.sampleScope ? placement.sampleScope : scope} · {formatGameCount(overview.games)} 场
        {placement && overview.games < placementBatch.minGames && " · 少量样本"}
      </p>
      {settlements.length > 0 && <>
        <table className="guide-star-comparisons" aria-label="同一体系按结算等级拆分">
          <thead><tr><th scope="col">结算等级</th><th scope="col">均名</th><th scope="col">前四率</th><th scope="col">场次</th></tr></thead>
          <tbody>{settlements.map(row => <tr key={row.level}>
            <th scope="row">{row.level} 级</th><td><strong>{row.mean.toFixed(2)}</strong></td>
            <td>{row.topFourRate === undefined ? "—" : percent.format(row.topFourRate)}</td>
            <td>{formatGameCount(row.games)}</td>
          </tr>)}</tbody>
        </table>
        <p className="guide-overview-source">能升到高等级的对局往往更顺，不能用两行均名之差估算升级收益。</p>
      </>}
      {starComparisons.length > 0 && <table className="guide-star-comparisons" aria-label="三星成型均名">
        <thead><tr><th scope="col">三星棋子</th><th scope="col">均名</th><th scope="col">场次</th></tr></thead>
        <tbody>{starComparisons.map(sample => <tr key={sample.url}>
          <th scope="row" title={sample.sampleLabel}>{starRowLabel(sample)}</th>
          <td><strong>{sample.mean.toFixed(2)}</strong></td>
          <td>{formatGameCount(sample.games)}</td>
        </tr>)}</tbody>
      </table>}
    </>}
    {!launchStats && inStage && showMatchStats && !overview && !fixedStatsOnly && <p className="guide-overview-source">当前阶段暂无快览数据。</p>}
    {matchStats && (!inStage || overview || compactFixed ? <details className={"guide-match-details" + (compactFixed ? " guide-fixed-match" : "")}
      key={compactFixed ? team.id : undefined} ref={matchDetails}>
      {compactFixed ? <summary>
        <span><strong>固定终盘</strong><span className="guide-fixed-match-board">{publicBoardName || guideBoardName(team)}</span></span>
        <span className="guide-fixed-match-action">样本与口径 <ChevronDown size={13} aria-hidden /></span>
      </summary> : <summary>对局数据</summary>}
      {matchStats}
    </details> : matchStats)}
  </section>;
  const equipment = <GuideEquipment key={team.id + activeStage} team={shownBoard} data={boardData} roles={shownRoles} selectedPiece={selectedPiece}
    onSelectPiece={selectPiece} guideHref={guideHref} sectionId={section.id} guideStats={!showFlex && !showPlayerBoard} detailView={detailView} />;
  const readerBlocks = { equipment, body: tempo, conditions: hasConditions && <section className="owner-page-conditions" aria-label="定阵条件">{conditions}</section>, stats };
  const inspector = unit && piece && <section className="guide-inspector" id="guide-piece-detail" aria-labelledby="guide-piece-title">
    <div className="reader-board-title guide-piece-head">
      <img src={unit.image} width={52} height={52} alt="" className={"guide-piece-portrait cost-" + unit.cost} />
      <div>
        <h3 id="guide-piece-title" ref={pieceTitle} tabIndex={-1}>{unit.name}</h3>
        <p className="piece-slot">{role && <>{role.label} · </>}{piece.stars} 星 · {unit.cost} 费</p>
      </div>
      <button type="button" aria-label="关闭棋子详情" onClick={closePiece}><X size={18} aria-hidden /></button>
    </div>
    {!!piece.items.length && <div className="read-items">{piece.items.map((id,i) => {
      const item = boardData.items.find(entry => entry.id === id);
      return item ? <a className="guide-item-link" href={itemLink(id, unit.id, guideHref)} key={i}><ItemIcon item={item} size={30} />{item.name}</a> : <span key={i}>{id}</span>;
    })}</div>}
    {pieceNote && <p>{pieceNote}</p>}
    {unit.id === "teemo" && notes.shortcuts.some(link => link.label === "热力与提莫") &&
      <a href={"#note-" + notes.shortcuts.find(link => link.label === "热力与提莫")!.blockId}>热力与提莫</a>}
    <UnitDetails embedded unit={unit} traits={boardData.traits} seasonId={boardData.id}
      defaultAugmented={augment?.unitId === unit.id} wornItems={piece.items} />
  </section>;

  return <>{live.note && <p role="status">{live.note}</p>}{renderHeader?.(team, detailView && !live.pending ? headerTools : performance, { title: ownerFields?.title, editTitle: ownerEditTitle })}
    {team.pilotApplied && team.publishedRosterNeedsReview && <p role="status">{team.pilotApplied.stats ?? "战绩待更新 · 阵容或定阵条件已调整"}</p>}
    <OwnerEditBar editor={ownerEditor} />
    <OwnerPageDrawer editor={ownerEditor} kind="guide" scope={section.title + " · " + guideBoardName(editBoard)}
      section={section} board={editBoard} data={season} />
    <section className={`guide-reader${section.reroll ? " guide-reroll" : ""}`} aria-label="阵容棋盘与运营">
    {!detailView && simpleStageControls}
    {!detailView && openingLine}
    {!detailView && oceanBoards ? <div className="guide-board-options" role="group" aria-label="阵容方案">
      <div className="guide-variants guide-ocean-choices">{oceanBoards.map(board => {
        const name = guideBoardName(board);
        const stage = name.match(/^(\d+级[^·]*?)\s*·\s*(.+)$/);
        return <button key={board.id} type="button" aria-label={name} aria-pressed={board.id === team.id} onClick={() => pickTeam(board)}>
          {stage && <small>{stage[1].trim()}</small>}
          <span className="guide-variant-name">{stage?.[2] ?? name}</span>
        </button>;
      })}</div>
    </div> : <div className={`guide-board-options${compactControls ? " guide-board-options--compact" : ""}${reviewedPhases ? " guide-board-options--reviewed" : ""}`}>
      {detailView && simpleStageControls}
      {!detailView && phaseControls}
      {detailView && authoredStageControls}
      {!!remainingPhases.length && <details className="guide-extra-phases" open={detailView && remainingPhases.some(currentStep) || undefined}><summary>其他运营阶段</summary>
        <div className="stage-options">{remainingPhases.map(phaseButton)}</div>
      </details>}
      {!detailView && !!linkedChoices.length && <nav className="guide-variants guide-route-choices" aria-label="选择成型阵容">
        {linkedChoices.map(({label, team: option}) => option &&
          <button key={option.id} type="button" aria-label={compactChoices ? label : undefined} aria-pressed={option.id === team.id} onClick={() => pickTeam(option)}>
            <strong>{compactChoices ? label.replace(/^\d+级\s*·\s*/, "") : label}</strong>
          </button>)}
      </nav>}
      {!detailView && !simpleStages && separateVariants.some(option => option.id !== team.id) && <nav className={stagedVariants ? "guide-variants guide-route-choices" : "guide-variants"} aria-label="选择阵容方案">{separateVariants.map(option =>
        <button key={option.id} type="button" aria-pressed={option.id === team.id} onClick={() => pickTeam(option)}>
          {!stagedVariants && <span className="guide-variant-kind">{guideBoardKind(section, option, primary)}</span>}
          <span className="guide-variant-name">{guideBoardName(option)}</span>
        </button>)}</nav>}
      {familyControls}
    </div>}
    {detailView && renderVariantStrip()}
    <div className="reader-layout">
      <div className="reader-play">
        {!detailView && authoredStageControls}
        <div ref={stageHeading} tabIndex={-1} className={`reader-board-title guide-board-head${boardNameInPhase && ownerEditor.editing ? " owner-page-anchor" : ""}`}
          data-owner-selected={boardNameInPhase && ownerEditor.active?.kind === "board" || undefined}>
          <h3>{boardTitle}</h3>{detailView ? phaseControls : boardActions}
          {backup && <button type="button" className="guide-stage-toggle"
            onClick={() => pickTeam(backup.parent)}>返回{guideBoardName(backup.parent)}</button>}
          {boardNameInPhase && editBoardName}
        </div>
        {detailView && !boardNameInPhase && (publicBoardName || ownerEditor.editing) && <div className="owner-page-anchor owner-page-board-name"
          data-owner-selected={ownerEditor.active?.kind === "board" || undefined}>
          <span>{publicBoardName || guideBoardName(team)}</span>{editBoardName}
        </div>}
        {canPublishPage && ownerEditor.editing && isOwnerStageParent(section, team) && <div className="owner-guide-stage-actions">
          <button type="button" className="guide-zoom-trigger" onClick={() => ownerEditor.open("stageBoards", "new")}>新增过渡盘</button>
          <button type="button" className="guide-zoom-trigger" onClick={() => ownerEditor.open("stageBoards")}>管理过渡盘</button>
        </div>}
        {canPublishPage && webStageParent && <a className="guide-zoom-trigger"
          href={canonicalGuidePath(section, webStageParent, { ownerEdit: "1" })}>返回主盘管理过渡盘</a>}
        {briefActive && <div className="guide-stage-brief" aria-live="polite">
          {quickEntry && <p><b>开局</b>{displayTraitNames(quickEntry)}</p>}
          {quickAction && quickAction !== quickEntry && <p data-board-action={showBoardAction || undefined}>
            <b>运营</b><span>{displayTraitNames(quickAction)}</span>{showBoardAction && editCopy}
          </p>}
          {nextAlternative && nextAlternative !== quickAction && <p><b>后续</b>{displayTraitNames(nextAlternative)}</p>}
          {isVariantSystem && firstMainBoard && firstMainBoard.id !== team.id && <p><b>变种</b>{selectedBoardLabel}
            <button type="button" onClick={() => pickTeam(firstMainBoard)}>回到主线 · {guideBoardName(firstMainBoard)}</button>
          </p>}
        </div>}
        {detailView && mobileCoreRoles.length > 0 && <div className="guide-mobile-core" aria-label="棋盘核心">
          {mobileCoreRoles.map(role => <span key={role.label + ":" + role.units.join(",")}>
            <b>{role.label}</b> {role.units.map(name).join("、")}
          </span>)}
        </div>}
        {formations && mainBoardActive && !showPlayerBoard && !showFlex && <div className="qiyana-positions" role="group" aria-label="奇亚娜站位">
          <button type="button" aria-pressed={!spread} onClick={() => { setSpread(false); setPiece(""); }}>开门</button>
          <button type="button" aria-pressed={spread} onClick={() => { setSpread(true); setPiece(""); }}>平铺</button>
          <span role="status">{spread ? "没看准对手，先平铺前排" : mirrored ? "双 C 切右侧，左侧拉人" : "双 C 切左侧，右侧拉人"}</span>
          <button type="button" aria-pressed={mirrored} onClick={() => { setMirrored(value => !value); setPiece(""); }}>左右镜像</button>
        </div>}
        {hasPlayerBoard && <div className="guide-player-board">
          <span>{showPlayerBoard ? "当前显示你的本机站位" : "当前显示官方原盘"}</span>
          <button type="button" className="guide-zoom-trigger" onClick={() => {
            setPlayerView(showPlayerBoard ? undefined : guideHref);
            setPiece(""); setZoomed(false);
          }}>{showPlayerBoard ? "查看官方原盘" : "查看我的站位"}</button>
        </div>}
        {live.pending ? <div className="read-board" aria-busy="true" style={{ minHeight: "min(60vw, 390px)" }}>
          <p role="status">正在核对当前站位…</p>
        </div> : <div className="read-board" data-guide-team-id={team.id} data-reader-phase={mainBoardActive && !showFlex && !showPlayerBoard ? "board" : "preview"} data-pilot-version={team.pilotApplied?.version} ref={board}>
          {leftLayout && <GuideCornerSwitch key={team.id} board={board} current={shownBoard} other={targetLeft ? officialBoard : leftLayout} left={targetLeft}
            onChange={left => { setTargetLeft(left); setPiece(""); }} />}
          <Board data={boardData} pieces={shownBoard.pieces} flexSlots={shownBoard.flexSlots} instrumentPositions={shownBoard.instrumentPositions} targeting={null} selectedId={selectedPiece} changedPositions={showFlex && flexPreview ? [flexPreview.position] : mainBoardActive ? changed : undefined} verifyReadback
          priorityPortraitUnitIds={detailView ? mobileCoreRoles.flatMap(role => role.units) : undefined}
          onCell={(_, picked, trigger) => selectPiece(picked?.instanceId === selectedPiece ? "" : picked?.instanceId ?? "", trigger)} />
          {leftLayout && <div className="guide-corner-hint" role="status">
            {targetLeft ? "牛头左二，洛克左三" : "牛头右二，洛克右三"} · 兔子站 H4，左右都能闪
          </div>}
        </div>}
        <div className="guide-board-footer">
          <ul className="read-traits" aria-label="已激活常规羁绊">{counts.map(trait => {
            const label = <><b>{trait.level}{trait.countMode === "stars" && "星"}</b>{trait.name}</>;
            return <li key={trait.id}>{publicationId && !showFlex && !showPlayerBoard
              ? <a href={boardTraitLink(trait.id, trait.level, section.id, team.id)} title={"查看" + trait.name + "各档战绩"}>{label}</a>
              : label}</li>;
          })}</ul>
        </div>
        {doorLayout && <details className="guide-formation" key={team.id}>
          <summary>开门站位</summary>
          <p>常规站位打不过再试。扎克要有石像鬼、狂徒、冕卫，男枪要有夜刃。</p>
          <div className="read-board"><Board data={boardData} {...doorLayout} readOnly
            targeting={null} selectedId={null} onCell={() => {}} /></div>
        </details>}
        {detailView && stageComparison}
        {nextStageCard}
        {boardFields?.stageBoards && <section className="owner-guide-stage-preview" aria-label="过渡盘草稿预览">
          <h4>过渡盘草稿</h4>
          {boardFields.stageBoards.length ? boardFields.stageBoards.map(stage => <details key={stage.teamId}>
            <summary>{stage.population}级 · {stage.name}</summary>
            <Board data={season} pieces={stage.pieces} instrumentPositions={stage.instrumentPositions} readOnly
              targeting={null} selectedId={null} onCell={() => {}} />
          </details>) : <p>当前主线无过渡盘。</p>}
        </section>}
        {detailView ? renderPromotionComparison() : stageComparison}
        {flexPreview && <div className="guide-flex-slot" aria-label="灵活位">
          <strong className="guide-flex-label">{showFlex ? "替换预览" : "灵活位"}</strong>
          <span className="guide-flex-swap">
            <span><img src={flexPreview.outgoing.image} width={24} height={24} alt="" />{flexPreview.outgoing.name}{flexPreview.condition}</span>
            <ArrowRight size={14} aria-hidden />
            <span><img src={flexPreview.incoming.image} width={24} height={24} alt="" />{flexPreview.incoming.name}先顶</span>
          </span>
          <span className="guide-flex-reason">{flexPreview.reason}</span>
          <button type="button" aria-pressed={showFlex} onClick={toggleFlex}>{showFlex ? "恢复原阵容" : "预览替换"}</button>
        </div>}
        {!detailView && mainBoardActive && (stageCopy.length > 0 || advice || nextPhase || notes.starHint) && <div className="guide-phase-workflow">
          {stageCopy.map((passage, index) => <p key={passage.source} id={passage.blockId ? "note-" + passage.blockId : undefined}>
            {index === 0 && advice && <a className="guide-patch-advice-chip" href={advice.href} title={displayTraitNames(advice.note)}>{advice.label}</a>}
            {displayTraitNames(passage.text)}
          </p>)}
          {notes.starHint && <p className="star-hint">{notes.starHint}</p>}
          {advice && !stageCopy.length && <p className="guide-patch-advice"><a href={advice.href}>{advice.label}</a> {displayTraitNames(advice.note)}</p>}
          {nextPhase && <div className="guide-next-phase">
            {nextRoster && <details className="guide-next-changes" key={nextBoard?.id ?? nextPhase.label}><summary>下一阶段换人</summary>{nextRoster}</details>}
            <button type="button" onClick={() => nextBoard ? pickTeam(nextBoard) : setRouteNote(nextPhase.label)}>
              {nextPhase.label} <ArrowRight size={15} aria-hidden />
            </button>
          </div>}
        </div>}
        {!route && notes.stage && !stageTeams.length && <button className="guide-stage-toggle" type="button" aria-expanded={showStage} onClick={() => setStage(!showStage)}>八人口过渡</button>}
        {!currentSystem && !oceanBoards && !simpleStages && !!otherStages.length && stageOptions.length === 1 && <button type="button" className="guide-stage-toggle"
          onClick={() => pickTeam(stageOptions[0])}>{guideBoardName(stageOptions[0])}</button>}
        {!currentSystem && !oceanBoards && !simpleStages && !!otherStages.length && stageOptions.length > 1 && <details className="guide-stage-list">
          <summary>其他过渡棋盘</summary>
          <div className="stage-options">{stageOptions.map(step => <button type="button" key={step.id} onClick={() => pickTeam(step)}>{step.id === primary.id ? "主阵" : guideBoardName(step)}</button>)}</div>
        </details>}
        {!!backups.length && !backup && <details className="guide-stage-list guide-backups">
          <summary>备选棋盘</summary>
          <div className="stage-options">{backups.map(option => <button key={option.board.id} type="button"
            onClick={() => {
              pickTeam(option.board);
              requestAnimationFrame(() => board.current?.closest(".reader-play")?.scrollIntoView({ block: "start" }));
            }}>{guideBoardName(option.board)}</button>)}</div>
        </details>}
        {showStage && <div className="stage-excerpt">{notes.stage}</div>}
        {!detailView && inspector}
      </div>
      <aside className="guide-sidebar" aria-label={detailView ? "配装、运营与战绩" : "配装与进场条件"}>
        {detailView && inspector}
        {detailView && orderedBlocks ? orderedBlocks.map(id => <Fragment key={id}>{readerBlocks[id]}</Fragment>)
          : <>{equipment}{detailView ? <>{tempo}{stats}</> : conditions}</>}
      </aside>
      <div className="reader-support">
        {mainBoardActive && renderNotes?.(team, detailView ? passages.map(passage => ({ ...passage, brief: !passage.linked })) : passages, notes.roles)}
        {!detailView && matchStats}
        {mainBoardActive && picture?.imageToken && <div className="reader-links">
        <div className="guide-actions">
          <a href={"/api/media/" + encodeURIComponent(picture.imageToken)} target="_blank" rel="noreferrer">飞书原图</a>
        </div>
        </div>}
      </div>
    </div>
    {comparing && <GuideCompareDialog start={team.id} onClose={() => setComparing(false)} />}
    {!live.pending && showPoster && <GuidePoster key={posterHistoryKey} section={posterSection} team={posterBoard} playerBoard={showPlayerBoard} data={boardData} variants={posterVariants} initialShare={posterShare}
      boardLink={publicationId ? boardViewLink(activeStage, showFlex ? flexPreview?.id : undefined) : undefined}
      pickVariant={(v, format) => { const next = teams.find(t => t.id === v.teamId);
        if (next && v.sectionId === section.id) pickTeam(next);
        else window.location.assign(posterShareLink(guideLink(v.sectionId, v.teamId, returnTo), format));
      }} close={() => setShowPoster(false)} />}
    {!live.pending && zoomed && <GuideBoardZoom title={detailView ? zoomTitle : section.title} stage={boardTitle} team={shownBoard} data={boardData} roles={shownRoles}
      initialPiece={selectedPiece} guideHref={guideHref} changedPositions={showFlex && flexPreview ? [flexPreview.position] : mainBoardActive ? changed : undefined}
      onClose={() => setZoomed(false)} onInspect={picked => {
        setZoomed(false);
        selectPiece(picked.instanceId, board.current?.querySelectorAll<HTMLButtonElement>(".board-hex")[picked.position]);
        if (picked.instanceId === selectedPiece) requestAnimationFrame(() => pieceTitle.current?.focus());
      }} />}
  </section>
  </>;
}
