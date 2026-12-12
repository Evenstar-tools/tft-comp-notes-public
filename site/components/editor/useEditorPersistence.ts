import { useCallback, useEffect, useRef, useState } from "react";
import { feishuBoardIssue } from "@/domain/document-flow";
import { guideLink } from "@/domain/guide-reading";
import { boardContentVersion, publishedBoardContent, type BoardPublishResult } from "@/domain/published-board-layout";
import { unitMap } from "@/data";
import { comboRequirements } from "@/domain/smeech-solver";
import { emptyTeam, mixedForms } from "@/domain/team";
import { independentDraft } from "@/domain/roster-import";
import { boardStages, stageLabels, readTeamStage } from "@/domain/team-stages";
import type { Team } from "@/domain/types";
import { request } from "../api";
import { clearGuideBoardTransfer, readGuideBoardSource, storeGuideBoardSource, type GuideBoardSource } from "../guide-board-transfer";
import { editorDraftSession, type RecentDraft } from "../editor-draft-sessions";
import { useOwnerSession } from "../OwnerSession";
import { readOwnerDraft, writeOwnerDraft } from "../owner-draft-storage";
import {
  findPlayerGuideTeam,
  isPlayerTeamStorageKey,
  readPlayerTeam,
  readPlayerTeams,
  savePlayerTeam,
} from "../player-team-storage";
import { trackToolAction } from "@/lib/analytics";
import { type Toast, type Section, meaningful, same } from "./editor-shared";
import type { EditorState } from "./useEditorState";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorSource } from "./useEditorSource";

export function useEditorPersistence({
  params, ownerMode, initialOwnerId, initialTeams, source, state, workspace,
}: {
  params: Pick<URLSearchParams, "get" | "has">;
  ownerMode: boolean;
  initialOwnerId?: string;
  initialTeams?: Team[];
  source: EditorSource;
  state: EditorState;
  workspace: Pick<EditorWorkspace,
    "setSelectedId" | "setPieceSelection" | "setReplacement" | "setWantedForm" | "setMobileReplace" |
    "setConditionsOpen" | "setCommandsOpen" | "setMobileTool">;
}) {
  const {
    copyId, sectionId, copyQuery, guideBoardId, openImportedConditions, pendingGuide, importKey, incomingDraft,
    handledImport, setComboOrigin, guideBoardSource, setGuideBoardSource, guideTarget,
  } = source;
  const { draftTeam, stage, draftRef, stageRef, teamRef, showDraft, setHistory, setFuture } = state;
  const {
    setSelectedId, setPieceSelection, setReplacement, setWantedForm, setMobileReplace, setConditionsOpen,
    setCommandsOpen, setMobileTool,
  } = workspace;
  const incomingTeamId = ownerMode ? params.get("team") : null;
  const incomingUnitId = params.get("unit");
  const handledTeam = useRef<string | null>(null);
  const teamNeedsChoice = useRef<string | null>(null);
  const [pendingOpen, setPendingOpen] = useState<{ team: Team; message: string } | null>(null);
  const [receipt, setReceipt] = useState<Team | null>(null);
  const [saved, setSaved] = useState<Team[] | null>(initialTeams ?? null);
  const [cloudReadFailed, setCloudReadFailed] = useState(false);
  const [localTeams, setLocalTeams] = useState<Team[]>([]);
  const [busy, setBusy] = useState<null | "save" | "export" | "writeback" | "import">(
    null,
  );
  const [toast, setToast] = useState<Toast | null>(null);
  const [restore, setRestore] = useState<Team | null>(null);
  const [legacyDraft, setLegacyDraft] = useState<Team>();
  const [draftChecked, setDraftChecked] = useState(false);
  const [sections, setSections] = useState<Section[] | null>(null);
  const [sectionsError, setSectionsError] = useState("");
  const [sectionsLoading, setSectionsLoading] = useState(false);
  const busyRef = useRef(false);
  const [guidePublishWarning, setGuidePublishWarning] = useState<{ message: string; boardVersion: string }>();

  const notify = useCallback((next: Toast) => setToast(next), []);
  useEffect(() => {
    if (!toast || toast.kind === "error") return;
    const timer = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    if (!ownerMode) {
      function refreshPlayerTeams(event?: StorageEvent) {
        try {
          const teams = readPlayerTeams();
          const current = draftRef.current;
          // Only follow another tab's save while our board still matches its previous revision.
          if (event?.oldValue && same(readPlayerTeam(current.id, event.oldValue), current)) {
            const latest = teams.find(team => team.id === current.id);
            if (latest && latest.revision > current.revision) {
              showDraft(latest, stageRef.current);
              setHistory([]);
              setFuture([]);
              setPieceSelection(null);
              notify({ kind: "info", text: "已同步另一页保存的阵容。" });
            }
          }
          setSaved(teams);
        } catch (error) {
          setSaved([]);
          notify({ kind: "error", text: error instanceof Error ? error.message : "暂时无法读取此浏览器保存的阵容。" });
        }
      }
      function refreshFromStorage(event: StorageEvent) {
        if (event.key === null || isPlayerTeamStorageKey(event.key)) refreshPlayerTeams(event);
      }
      refreshPlayerTeams();
      window.addEventListener("storage", refreshFromStorage);
      return () => window.removeEventListener("storage", refreshFromStorage);
    }
    if (initialTeams) return;
    request<{ teams: Team[] }>("/api/teams")
      .then((data) => setSaved(data.teams))
      .catch((error) => {
        setCloudReadFailed(true);
        setSaved([]);
        notify({ kind: "error", text: error.message });
      });
  }, [initialTeams, notify, ownerMode, draftRef, showDraft, stageRef, setHistory, setFuture, setPieceSelection]);

  const known = saved?.find((entry) => entry.id === draftTeam.id);
  const dirty = known ? !same(known, draftTeam) : meaningful(draftTeam);

  const { session } = useOwnerSession();
  const ownerId = ownerMode ? initialOwnerId ?? session?.user?.id : undefined;
  const shelf = useRef<ReturnType<typeof editorDraftSession> | null>(null);
  const pendingRestore = useRef<RecentDraft | null>(null);
  const [recentDrafts, setRecentDrafts] = useState<RecentDraft[]>([]);
  const restorePlayerDraft = useCallback(() => {
    try {
      const draft = shelf.current?.resume();
      if (draft) showDraft(draft.team, draft.stage, draft.guideBoardSource);
    } catch {
      notify({ kind: "error", text: "无法读取本机草稿，请检查浏览器的站点存储设置。" });
    }
  }, [notify, showDraft]);
  useEffect(() => {
    if (draftChecked || (ownerMode && (!saved || !ownerId))) return;
    setDraftChecked(true);
    try {
      const drafts = shelf.current ??= editorDraftSession(ownerId);
      if (!ownerMode) {
        if (!importKey && !params.has("team")) restorePlayerDraft();
        return;
      }
      const legacy = readOwnerDraft(localStorage, cloudReadFailed ? null : saved);
      setLegacyDraft(legacy.legacy);
      let previous = drafts.resume();
      if (!previous && (legacy.restore || legacy.resume)) {
        const team = (legacy.restore ?? legacy.resume)!;
        drafts.save({ team, stage: team.mainStage ?? "late", guideBoardSource: readGuideBoardSource(team.id) }, !!legacy.restore);
        previous = drafts.resume();
        if (previous) writeOwnerDraft(localStorage, null, false);
      }
      if (!previous) return;
      const { team, stage, guideBoardSource } = previous;
      const latest = saved?.find(row => row.id === team.id);
      if (previous.dirty && (!latest || !same({ ...team, revision: latest.revision, updatedAt: latest.updatedAt }, latest))) {
        pendingRestore.current = previous;
        setRestore(team);
      } else if (latest) showDraft(latest, stage, guideBoardSource);
    } catch {
      notify({ kind: "error", text: "无法读取本机草稿。请检查浏览器存储空间或站点存储设置。" });
    }
  }, [ownerId, ownerMode, saved, cloudReadFailed, draftChecked, importKey, params, notify, restorePlayerDraft, showDraft]);
  useEffect(() => {
    if (!draftChecked || restore || (cloudReadFailed && !known && !dirty) ||
        (!ownerMode && (params.has("team") || (importKey && handledImport.current !== importKey)))) return;
    try {
      shelf.current?.save({ team: draftTeam, stage, guideBoardSource }, dirty);
    } catch (error) {
      const full = error instanceof DOMException && error.name === "QuotaExceededError";
      notify({ kind: "error", text: (full ? "浏览器存储空间不足，" : "") + "本机草稿未暂存，请及时保存或导出当前阵容。" });
    }
  }, [draftTeam, stage, guideBoardSource, draftChecked, restore, cloudReadFailed, known, dirty, importKey, ownerMode, params, notify]);

  function listDrafts() {
    try { setRecentDrafts(shelf.current?.recent() ?? []); }
    catch { notify({ kind: "error", text: "无法读取本机草稿。" }); }
  }
  function currentDraft(draft: RecentDraft) {
    if (shelf.current?.unchanged(draft)) return true;
    if (draft === pendingRestore.current) {
      const updated = shelf.current?.resume();
      pendingRestore.current = updated?.dirty ? updated : null;
      setRestore(pendingRestore.current?.team ?? null);
    }
    listDrafts();
    notify({ kind: "error", text: "这份草稿已在另一页更改或移除，请重新核对。" });
    return false;
  }
  function discardDraft(draft = pendingRestore.current) {
    try {
      if (!draft || !currentDraft(draft)) return;
      if (!shelf.current?.discard(draft)) throw new Error();
      if (draft === pendingRestore.current) { setRestore(null); pendingRestore.current = null; }
      listDrafts();
    } catch { notify({ kind: "error", text: "草稿已变化或无法移除，请重新打开阵容库核对。" }); }
  }
  function recoverDraft(draft: RecentDraft) {
    try {
      if (!shelf.current || restore || !currentDraft(draft)) return;
      if (dirty) shelf.current.save({ team: draftTeam, stage, guideBoardSource }, dirty);
      shelf.current.fork();
      activate(draft.team, "已恢复本机草稿", draft);
    } catch { notify({ kind: "error", text: "当前阵容无法暂存，请保存后再切换。" }); }
  }

  const incomingGuideSource = pendingGuide?.source?.sourceGuide;
  const playerGuideCopy = !ownerMode && saved && incomingGuideSource
    ? findPlayerGuideTeam(saved, incomingGuideSource) : undefined;
  const initializingPlayer = !ownerMode && saved === null;
  const incomingTeam = saved?.find((entry) => entry.id === incomingTeamId);
  useEffect(() => {
    if (incomingUnitId && unitMap.has(incomingUnitId)) {
      setSelectedId(incomingUnitId);
      setPieceSelection(null);
    }
  }, [incomingUnitId]);
  useEffect(() => {
    if (!incomingTeamId || handledTeam.current === incomingTeamId || !saved || !draftChecked) return;
    if (restore || dirty) { teamNeedsChoice.current = incomingTeamId; return; }
    if (teamNeedsChoice.current === incomingTeamId) return;
    handledTeam.current = incomingTeamId;
    if (incomingTeam) {
      showDraft(incomingTeam);
      setHistory([]);
      setFuture([]);
      setPieceSelection(null);
    }
  }, [incomingTeamId, incomingTeam, saved, draftChecked, restore, dirty, showDraft]);
  const finishImport = useCallback((incoming: Team | null) => {
    handledImport.current = importKey;
    const url = new URL(window.location.href);
    for (const key of ["guideBoard", "combo", "plan", "copy", "publication", "section", "conditions"]) url.searchParams.delete(key);
    const origin = url.searchParams.get("from");
    url.searchParams.delete("from");
    window.history.replaceState(window.history.state, "", url.pathname + url.search);
    if (guideBoardId) clearGuideBoardTransfer(guideBoardId);
    if (!incoming) {
      if (!ownerMode && !meaningful(draftRef.current)) restorePlayerDraft();
      return;
    }
    const guide = pendingGuide?.source;
    const board = guide && readTeamStage(incoming, incoming.mainStage ?? "late");
    const draft = guide && board && !playerGuideCopy
      ? independentDraft({ ...board, name: guide.title.slice(0, 80) }, emptyTeam()) : playerGuideCopy ?? incoming;
    let source: GuideBoardSource | undefined;
    if (guide && board) {
      if (ownerMode && guide.target) draft.pieces = board.pieces;
      source = {
        draftId: draft.id, title: guide.title, href: guide.href,
        target: ownerMode && guide.target ? { ...guide.target, expectedBoard: boardContentVersion(board), boardOverrideConflict: guide.team.boardOverrideConflict } : undefined,
        conditionContext: guide.conditionContext, sharedConditions: guide.sharedConditions, sourceGuide: guide.sourceGuide,
        ...(!ownerMode && {
          officialBoard: { pieces: board.pieces, instrumentPositions: board.instrumentPositions },
          restoredPlayerTeam: !!playerGuideCopy,
        }),
      };
      storeGuideBoardSource(source);
    }
    setComboOrigin(guide ? "" : copyQuery && sectionId && copyId ? guideLink(sectionId, copyId) : origin?.startsWith("/combos?") ? origin : "/combos");
    setRestore(null);
    showDraft(draft, undefined, source);
    if (guide && ownerMode && openImportedConditions) setConditionsOpen(true);
    setReplacement(null); setMobileReplace(false);
    setHistory([]); setFuture([]); setWantedForm(null);
    const focus = (guide ? draft.pieces.find(piece => piece.unitId === guide.focusUnit) ??
      draft.pieces.find(piece => piece.items.length === 3) : draft.pieces.find(piece => piece.stars === 2)) ?? draft.pieces[0];
    setSelectedId(focus?.unitId ?? null);
    setPieceSelection(focus ? { id: focus.instanceId } : null);
    if (!guide && !copyQuery) {
      const pending = comboRequirements(draft.comboPlan)?.emblems.length;
      trackToolAction({ action: pending ? "combo_pending" : "combo_ready", surface: "editor" });
      notify({ kind: "ok", text: pending ? "组合已带入，待分配纹章" : "组合已带入新草稿" });
    } else if (copyQuery) notify({ kind: "ok", text: "棋盘已复制到新草稿" });
  }, [importKey, guideBoardId, pendingGuide, playerGuideCopy, copyQuery, sectionId, copyId, ownerMode, openImportedConditions, restorePlayerDraft, notify, showDraft]);
  useEffect(() => {
    if (!importKey || handledImport.current === importKey || !draftChecked || !saved) return;
    if (guideBoardId ? !pendingGuide : copyQuery && !incomingDraft) return;
    if (!incomingDraft) {
      if (!guideBoardId && !copyQuery) trackToolAction({ action: "combo_error", surface: "editor" });
      finishImport(null);
      notify({ kind: "error", text: guideBoardId ? "棋盘没有带过来，请回到攻略重新带入。" :
        "组合链接无效或与当前赛季不符，请回到凑羁绊重新选择。" });
    } else if (!restore && !dirty) finishImport(incomingDraft);
  }, [importKey, guideBoardId, pendingGuide, copyQuery, incomingDraft, draftChecked, saved, restore, dirty, finishImport, notify]);
  const pendingTeam = incomingTeamId && handledTeam.current !== incomingTeamId;
  const writeIssue = feishuBoardIssue(draftTeam);
  const writableSections = sections?.filter((entry) => entry.level === 2 || entry.id === known?.sectionId) ?? [];

  async function run(kind: "save" | "export" | "writeback" | "import", work: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    try {
      await work();
    } catch (error) {
      notify({
        kind: "error",
        text: error instanceof Error ? error.message : "操作没有完成，草稿已保留。",
      });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }
  async function save(current = draftRef.current) {
    for (const option of boardStages) {
      if (mixedForms(readTeamStage(current, option).pieces))
        throw new Error(`请先选择${stageLabels[option]}棋盘保留的阿卡丽形态`);
    }
    const existing = saved?.find((entry) => entry.id === current.id);
    if (ownerMode && existing && same(existing, current)) return current;
    const sourceGuide = guideBoardSource?.draftId === current.id ? guideBoardSource.sourceGuide : current.sourceGuide;
    const savedTeam = ownerMode ? (await request<{ team: Team }>("/api/teams", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(current),
      })).team : await savePlayerTeam(sourceGuide ? { ...current, sourceGuide } : current);
    const openDraft = draftRef.current;
    if (openDraft.id === current.id) {
      const next = openDraft === current ? savedTeam : {
        ...openDraft, revision: savedTeam.revision, updatedAt: savedTeam.updatedAt,
        ...(savedTeam.sourceGuide && { sourceGuide: savedTeam.sourceGuide }),
      };
      showDraft(next, stageRef.current);
    }
    setSaved((prev) => [
      savedTeam,
      ...(prev ?? []).filter((entry) => entry.id !== savedTeam.id),
    ]);
    return savedTeam;
  }
  const saveNow = () =>
    run("save", async () => {
      if (!teamRef.current.name.trim())
        throw new Error("先给阵容起个名字再保存。");
      await save();
      if (!ownerMode) trackToolAction({ action: "editor_save_local", surface: "editor" });
      notify({ kind: "ok", text: ownerMode ? guideTarget ? "云端副本已保存。" : "已保存到云端" : "已保存到此浏览器" });
    });
  const publishGuide = (confirmedBoard?: string) => run("save", async () => {
    if (!guideTarget || !guideBoardSource) return;
    const current = draftRef.current;
    if (stageRef.current !== "late") throw new Error("切回带入的后期盘再发布原棋盘。");
    if (!readTeamStage(current, "late").pieces.length) throw new Error("棋盘至少需要一枚棋子");
    const saved = await save(current).catch(reason => {
      throw new Error("云端副本保存未确认，尚未开始发布。" + (reason instanceof Error ? reason.message : ""));
    });
    const board = publishedBoardContent(readTeamStage(saved, "late"));
    const version = boardContentVersion(board);
    setGuidePublishWarning(undefined);
    let publicationId = guideTarget.publicationId;
    try {
      if (guideBoardSource.publishError) {
        const query = new URLSearchParams({ section: guideTarget.sectionId, team: guideTarget.teamId });
        const latest = await request<{ publicationId: string; team: Team }>("/api/publication/board?" + query);
        const currentVersion = boardContentVersion(latest.team);
        if (currentVersion !== guideTarget.expectedBoard && currentVersion !== boardContentVersion(board))
          throw new Error("原棋盘已有改动，请查看最新原盘并核对云端副本。");
        publicationId = latest.publicationId;
        if (currentVersion === version && !latest.team.boardOverrideConflict) {
          published(publicationId, latest.team);
          return;
        }
      }
      const result = await request<BoardPublishResult>("/api/publication/board", {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publicationId, sectionId: guideTarget.sectionId, expectedBoard: guideTarget.expectedBoard,
          confirmWarnings: confirmedBoard === version, team: { id: guideTarget.teamId, ...board } }),
      });
      if ("warning" in result) {
        setGuidePublishWarning({ message: result.warning, boardVersion: version });
        return;
      }
      published(result.publicationId, result.team);
    } catch (reason) {
      const source = { ...guideBoardSource, publishError: reason instanceof Error ? reason.message : "发布请求未完成" };
      storeGuideBoardSource(source);
      setGuideBoardSource(source);
    }
    function published(id: string, publishedTeam: Team) {
      const source = { ...guideBoardSource!, publishError: undefined,
        target: { ...guideTarget!, publicationId: id, expectedBoard: boardContentVersion(publishedTeam), boardOverrideConflict: undefined },
        published: boardContentVersion(board),
      };
      storeGuideBoardSource(source);
      setGuideBoardSource(source);
      notify({ kind: "ok", text: "云端副本已保存，当前棋盘已发布。" });
    }
  });
  const publishGuideNow = () => publishGuide();
  const confirmGuidePublish = () => guidePublishWarning && publishGuide(guidePublishWarning.boardVersion);
  const cancelGuidePublish = () => setGuidePublishWarning(undefined);
  function activate(next: Team, message: string, draft?: RecentDraft) {
    setPendingOpen(null);
    if (next.id === incomingTeamId) handledTeam.current = next.id;
    const recovered = draft ?? (pendingRestore.current?.team === next ? pendingRestore.current : null);
    if (recovered) showDraft(next, recovered.stage, recovered.guideBoardSource);
    else showDraft(next);
    pendingRestore.current = null;
    setWantedForm(null);
    setComboOrigin("");
    setSelectedId(null);
    setPieceSelection(null);
    setReplacement(null);
    setMobileReplace(false);
    setCommandsOpen(false);
    setMobileTool("units");
    setHistory([]);
    setFuture([]);
    setRestore(null);
    notify({ kind: "info", text: message });
  }
  function open(next: Team, message: string) {
    const previous = pendingRestore.current;
    if (previous?.team === next && !currentDraft(previous)) return false;
    if (dirty || (restore && restore !== next)) {
      setPendingOpen({ team: next, message });
      return false;
    }
    activate(next, message);
    return true;
  }

  async function loadSections(force = false) {
    if ((sections && !force) || sectionsLoading) return;
    setSectionsLoading(true);
    setSectionsError("");
    try {
      const data = await request<{ sections: Section[] }>("/api/document");
      setSections(data.sections);
    } catch (error) {
      setSectionsError(error instanceof Error ? error.message : "读取飞书章节失败");
    } finally {
      setSectionsLoading(false);
    }
  }

  return {
    incomingTeamId, incomingUnitId, handledTeam, pendingOpen, setPendingOpen, receipt, setReceipt,
    recentDrafts, listDrafts, discardDraft, recoverDraft,
    saved, setSaved, localTeams, setLocalTeams, busy, busyRef, toast, setToast, restore, setRestore, legacyDraft, draftChecked,
    sections, sectionsError, sectionsLoading, known, dirty, playerGuideCopy, initializingPlayer, incomingTeam, pendingTeam,
    writeIssue, writableSections, finishImport, run, save, saveNow, publishGuideNow, guidePublishWarning, confirmGuidePublish,
    cancelGuidePublish, activate, open, loadSections, notify,
  };
}

export type EditorPersistence = ReturnType<typeof useEditorPersistence>;
