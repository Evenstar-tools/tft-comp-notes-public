import { useCallback, useEffect, useRef, useState } from "react";
import { feishuBoardIssue } from "@/domain/document-flow";
import { guideLink } from "@/domain/guide-reading";
import { boardContentVersion, publishedBoardContent, type BoardPublishResult } from "@/domain/published-board-layout";
import { unitMap } from "@/data";
import { comboRequirements } from "@/domain/smeech-solver";
import { emptyTeam, mixedForms } from "@/domain/team";
import { teamBoardSchema } from "@/domain/team-board-schema";
import { independentDraft } from "@/domain/roster-import";
import { boardStages, stageLabels, readTeamStage } from "@/domain/team-stages";
import type { BoardStage, Team } from "@/domain/types";
import { request } from "../api";
import { takeGuideBoardTransfer, type GuideBoardSource } from "../guide-board-transfer";
import {
  isPlayerTeamStorageKey,
  readPlayerTeams,
  savePlayerTeam,
} from "../player-team-storage";
import { trackToolAction } from "@/lib/analytics";
import { type Toast, type Section, meaningful, same } from "./editor-shared";
import type { EditorState } from "./useEditorState";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorSource } from "./useEditorSource";

export function useEditorPersistence({
  params, ownerMode, initialTeams, source, state, workspace,
}: {
  params: Pick<URLSearchParams, "get">;
  ownerMode: boolean;
  initialTeams?: Team[];
  source: EditorSource;
  state: EditorState;
  workspace: Pick<EditorWorkspace,
    "setSelectedId" | "setPieceSelection" | "setReplacement" | "setWantedForm" | "setMobileReplace" |
    "setConditionsOpen" | "setDuelOpen" | "setCommandsOpen" | "setMobileTool">;
}) {
  const {
    copyId, sectionId, copyQuery, guideBoardId, openImportedConditions, importKey, incomingDraft,
    handledImport, setComboOrigin, guideBoardSource, setGuideBoardSource, guideTarget,
  } = source;
  const { draftTeam, draftRef, stageRef, showDraft, setHistory, setFuture } = state;
  const {
    setSelectedId, setPieceSelection, setReplacement, setWantedForm, setMobileReplace, setConditionsOpen,
    setCommandsOpen, setMobileTool, setDuelOpen,
  } = workspace;
  const incomingTeamId = ownerMode ? params.get("team") : null;
  const incomingUnitId = params.get("unit");
  const handledTeam = useRef<string | null>(null);
  const [pendingOpen, setPendingOpen] = useState<{ team: Team; message: string; stage?: BoardStage } | null>(null);
  const [receipt, setReceipt] = useState<Team | null>(null);
  const [saved, setSaved] = useState<Team[] | null>(initialTeams ?? null);
  const [localTeams, setLocalTeams] = useState<Team[]>([]);
  const [busy, setBusy] = useState<null | "save" | "export" | "writeback" | "import">(
    null,
  );
  const [toast, setToast] = useState<Toast | null>(null);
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
      function refreshPlayerTeams() {
        try {
          setSaved(readPlayerTeams());
        } catch (error) {
          setSaved([]);
          notify({ kind: "error", text: error instanceof Error ? error.message : "暂时无法读取此浏览器保存的阵容。" });
        }
      }
      function refreshFromStorage(event: StorageEvent) {
        if (event.key === null || isPlayerTeamStorageKey(event.key)) refreshPlayerTeams();
      }
      refreshPlayerTeams();
      window.addEventListener("storage", refreshFromStorage);
      return () => window.removeEventListener("storage", refreshFromStorage);
    }
    if (initialTeams) return;
    request<{ teams: Team[] }>("/api/teams")
      .then((data) => setSaved(data.teams))
      .catch((error) => {
        setSaved([]);
        notify({ kind: "error", text: error.message });
      });
  }, [initialTeams, notify, ownerMode]);

  const known = saved?.find((entry) => entry.id === draftTeam.id);
  const dirty = known ? !same(known, draftTeam) : meaningful(draftTeam);

  const initializing = (!saved && (!ownerMode || !!incomingTeamId)) || (!!copyQuery && !incomingDraft && !source.copyError);
  const incomingTeam = saved?.find((entry) => entry.id === incomingTeamId);
  useEffect(() => {
    if (incomingUnitId && unitMap.has(incomingUnitId)) {
      setSelectedId(incomingUnitId);
      setPieceSelection(null);
    }
  }, [incomingUnitId]);
  useEffect(() => {
    if (!incomingTeam || handledTeam.current === incomingTeam.id || importKey) return;
    handledTeam.current = incomingTeam.id;
    const url = new URL(window.location.href);
    url.searchParams.delete("team");
    window.history.replaceState(null, "", url.pathname + url.search);
    showDraft(incomingTeam);
    setHistory([]);
    setFuture([]);
    setPieceSelection(null);
  }, [incomingTeam, importKey, showDraft, setHistory, setFuture, setPieceSelection]);

  useEffect(() => {
    if (!importKey || handledImport.current === importKey || (copyQuery && !incomingDraft)) return;
    handledImport.current = importKey;
    const guide = guideBoardId ? takeGuideBoardTransfer(guideBoardId) : undefined;
    const incoming = guideBoardId ? guide?.team : incomingDraft;
    const url = new URL(window.location.href);
    const openDuel = url.searchParams.get("duel") === "1";
    for (const key of ["guideBoard", "combo", "plan", "copy", "publication", "section", "conditions", "team", "duel"]) url.searchParams.delete(key);
    const origin = url.searchParams.get("from");
    url.searchParams.delete("from");
    window.history.replaceState(null, "", url.pathname + url.search);
    if (!incoming) {
      if (!guideBoardId && !copyQuery) trackToolAction({ action: "combo_error", surface: "editor" });
      notify({ kind: "error", text: guideBoardId ? "棋盘没有带过来，请回到攻略重新带入。" :
        "组合链接无效或与当前赛季不符，请回到凑羁绊重新选择。" });
      return;
    }
    const board = guide && readTeamStage(incoming, incoming.mainStage ?? "late");
    const draft = guide && board
      ? guide.playerTeam ?? independentDraft({ ...board, name: guide.title.slice(0, 80) }, emptyTeam())
      : incoming;
    let source: GuideBoardSource | undefined;
    if (guide && board) {
      // Keep valid instance IDs. Legacy boards need the UUIDs from independentDraft
      // for saving, but optimistic concurrency must still compare the original IDs.
      const bound = ownerMode && guide.target;
      if (bound && teamBoardSchema.safeParse({ pieces: board.pieces }).success) draft.pieces = board.pieces;
      source = {
        draftId: draft.id, title: guide.title, href: guide.href,
        importedVersion: bound && draft.pieces !== board.pieces ? boardContentVersion(draft) : undefined,
        target: ownerMode && guide.target ? { ...guide.target, expectedBoard: boardContentVersion(board), boardOverrideConflict: guide.team.boardOverrideConflict } : undefined,
        conditionContext: guide.conditionContext, sharedConditions: guide.sharedConditions, sourceGuide: guide.sourceGuide,
        ...(!ownerMode && {
          officialBoard: { pieces: board.pieces, instrumentPositions: board.instrumentPositions },
        }),
      };
    }
    setComboOrigin(guide ? "" : copyQuery && sectionId && copyId ? guideLink(sectionId, copyId) : origin?.startsWith("/combos?") ? origin : "/combos");
    showDraft(draft, undefined, source);
    if (guide && ownerMode && openImportedConditions) setConditionsOpen(true);
    else if (guide && openDuel) setDuelOpen(true);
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
  }, [importKey, guideBoardId, incomingDraft, copyQuery, sectionId, copyId, ownerMode, openImportedConditions, notify, showDraft]);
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
        text: error instanceof Error ? error.message : "操作没有完成，当前棋盘仍在本页。",
      });
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }
  async function save(current = draftRef.current) {
    if (!current.name.trim()) throw new Error("先给阵容起个名字再保存。");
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
      setGuideBoardSource(source);
    }
    function published(id: string, publishedTeam: Team) {
      const source = { ...guideBoardSource!, publishError: undefined, importedVersion: undefined,
        target: { ...guideTarget!, publicationId: id, expectedBoard: boardContentVersion(publishedTeam), boardOverrideConflict: undefined },
        published: boardContentVersion(board),
      };
      setGuideBoardSource(source);
      notify({ kind: "ok", text: "云端副本已保存，当前棋盘已发布。" });
    }
  });
  const publishGuideNow = () => publishGuide();
  const confirmGuidePublish = () => guidePublishWarning && publishGuide(guidePublishWarning.boardVersion);
  const cancelGuidePublish = () => setGuidePublishWarning(undefined);
  function activate(next: Team, message: string, stage?: BoardStage) {
    setPendingOpen(null);
    showDraft(next, stage);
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
    notify({ kind: "info", text: message });
  }
  function open(next: Team, message: string, stage?: BoardStage) {
    if (dirty) {
      setCommandsOpen(false);
      setPendingOpen({ team: next, message, stage });
      return;
    }
    activate(next, message, stage);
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
    incomingTeamId, incomingUnitId, pendingOpen, setPendingOpen, receipt, setReceipt,
    saved, setSaved, localTeams, setLocalTeams, busy, busyRef, toast, setToast,
    sections, sectionsError, sectionsLoading, known, dirty, initializing, incomingTeam,
    writeIssue, writableSections, run, save, saveNow, publishGuideNow, guidePublishWarning, confirmGuidePublish,
    cancelGuidePublish, activate, open, loadSections, notify,
  };
}

export type EditorPersistence = ReturnType<typeof useEditorPersistence>;
