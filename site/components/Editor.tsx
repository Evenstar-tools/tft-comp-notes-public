"use client";
import { EditorArtContext } from "./GameIconImage";
import { editorArt } from "./editor-art";
import { useMemo, useRef, useState } from "react";
import { CircleCheck, TriangleAlert, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { editableTeamConditions, sharedGuideEditorConditions } from "@/domain/guide-equipment-conditions";
import { boardContentVersion } from "@/domain/published-board-layout";
import type { HeroItemSample, HeroItemSource } from "@/domain/hero-insights";
import { season } from "@/data";
import { unpackPublicPagePayload } from "@/lib/public-page-payload";
import { readTeamStage } from "@/domain/team-stages";
import type { Team } from "@/domain/types";
import { EditorConditions } from "./EditorConditions";
import { MatrixDialog } from "./MatrixDetails";
import { useCan } from "./OwnerSession";
import { readGuideBoardSource } from "./guide-board-transfer";
import { PublishGuideDialog } from "./PublishGuideDialog";
import { GuidePoster } from "./GuidePoster";
import { importPlayerTeams, readPlayerTeams } from "./player-team-storage";
import { compatiblePlayerBackup } from "./editor/editor-shared";
import { useEditorState } from "./editor/useEditorState";
import { useEditorWorkspace } from "./editor/useEditorWorkspace";
import { useEditorSource } from "./editor/useEditorSource";
import { useEditorPersistence } from "./editor/useEditorPersistence";
import { useEditorBoard } from "./editor/useEditorBoard";
import { useEditorShortcuts } from "./editor/useEditorShortcuts";
import { EditorNotices } from "./editor/EditorNotices";
import { EditorToolbar } from "./editor/EditorToolbar";
import { EditorBoardArea } from "./editor/EditorBoardArea";
import { EditorShelf } from "./editor/EditorShelf";
import { EditorDossier } from "./editor/EditorDossier";
import { EditorWorkspaceSide } from "./editor/EditorWorkspaceSide";
import "./editor-workspace.css";

export function Editor({ ownerMode = false, initialOwnerId, initialTeams, packedCommonItems, gearSource }: {
  ownerMode?: boolean;
  initialOwnerId?: string;
  initialTeams?: Team[];
  packedCommonItems: string;
  gearSource: HeroItemSource;
}) {
  const commonItems = useMemo(() => unpackPublicPagePayload<Record<string, HeroItemSample[]>>(packedCommonItems), [packedCommonItems]);
  const params = useSearchParams();
  const source = useEditorSource(params, ownerMode);
  const { guideBoardSource, setGuideBoardSource, guideTarget } = source;
  const state = useEditorState(ownerMode, setGuideBoardSource);
  const { draftTeam, stage, team, history, draftRef, commit } = state;
  const backupInput = useRef<HTMLInputElement>(null);
  // Publishing a guide board needs the publish role; other members save their copy.
  const canPublish = useCan("publish");
  const publishOriginal = !!guideTarget && stage === "late" && canPublish;
  const [publishGuideOpen, setPublishGuideOpen] = useState(false);
  const [showPoster, setShowPoster] = useState(false);
  const workspace = useEditorWorkspace(params, team);
  const { quickOpen, notesOpen, setNotesOpen, conditionsOpen, setConditionsOpen, matrixMode, mobileTool, mobileReplace } = workspace;

  const persistence = useEditorPersistence({ params, ownerMode, initialOwnerId, initialTeams, source, state, workspace });
  const { saved, setSaved, known, busy, initializingPlayer, restore, pendingOpen, open, run, notify, save, toast, setToast } = persistence;
  const context = guideBoardSource?.conditionContext;
  const canEditShared = !!guideTarget && guideTarget.teamId === context?.source.teamId;
  const conditions = draftTeam.conditions ?? context?.boardRows ?? editableTeamConditions(guideTarget
    ? { ...draftTeam, id: guideTarget.teamId, sectionId: guideTarget.sectionId } : draftTeam);
  const sharedConditions = draftTeam.guideConditions ?? context?.guideRows ?? guideBoardSource?.sharedConditions ??
    sharedGuideEditorConditions(saved ?? [], guideTarget?.sectionId ?? draftTeam.sectionId, guideTarget?.teamId ?? draftTeam.id);
  const conditionCount = conditions.length + sharedConditions.length + (context?.reference?.rows.length ?? 0);
  const draftBoardVersion = guideTarget && boardContentVersion(readTeamStage(draftTeam, "late"));
  const guidePublished = !!guideBoardSource?.published && guideBoardSource.published === draftBoardVersion;
  const matchesPublicBoard = !!draftBoardVersion && draftBoardVersion === guideTarget?.expectedBoard && !guideTarget.boardOverrideConflict;
  const offerOriginalPublish = publishOriginal && (!!guideBoardSource?.publishError || (!matchesPublicBoard && !guidePublished));
  const pendingLabel = canEditShared && draftTeam.guideConditions !== undefined ? "当前棋盘及整套攻略条件待发布" : "当前棋盘待发布";
  const priorGuideCopy = useMemo(() => {
    if (!guideTarget || known || history.length || !saved) return;
    // Titles can collide. Prefer a copy tied to the same guide and board,
    // even after a rename. A name alone requires explicit confirmation.
    let candidate: Team | undefined;
    for (const entry of saved) {
      if (entry.id === draftTeam.id || entry.sectionId) continue;
      const source = readGuideBoardSource(entry.id)?.target ?? entry.sourceGuide;
      if (source) {
        if (source.sectionId === guideTarget.sectionId && source.teamId === guideTarget.teamId)
          return { team: entry, verified: true };
      } else if (!candidate && entry.name === draftTeam.name) candidate = entry;
    }
    if (candidate) return { team: candidate, verified: false };
  }, [guideTarget, known, history.length, saved, draftTeam.id, draftTeam.name]);
  const board = useEditorBoard(state, workspace, guideBoardSource, persistence);

  useEditorShortcuts(state, board, persistence, workspace);

  const dossier = <EditorDossier workspace={workspace} board={board} commonItems={commonItems} gearSource={gearSource} />;
  const noteField = (
    <label className="field">
      <span className="sr-only">阵容备注</span>
      <textarea
        value={team.notes}
        rows={4}
        maxLength={10000}
        onChange={(event) =>
          commit((prev) => ({ ...prev, notes: event.target.value }))
        }
        placeholder="主 C、替换位、过渡要点…"
      />
    </label>
  );

  return (
    <EditorArtContext.Provider value={editorArt}><div className="editor">
      {!ownerMode && <input
        ref={backupInput}
        type="file"
        accept=".json,application/json"
        aria-label="本机阵容备份文件"
        hidden
        onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (!file) return;
          void run("import", async () => {
            const { added, copies } = await importPlayerTeams(await file.text(), draftRef.current.id, compatiblePlayerBackup);
            setSaved(readPlayerTeams());
            notify({ kind: "ok", text: `已导入 ${added} 套阵容到此浏览器${copies ? `，其中 ${copies} 套保存为副本` : ""}。` });
          });
        }}
      />}
      {showPoster && <GuidePoster team={draftTeam} data={season} close={() => setShowPoster(false)}
        setDefault={posterFormat => commit(prev => ({...prev, posterFormat}))} />}
      {publishOriginal && persistence.guidePublishWarning && <MatrixDialog title="确认发布棋盘"
        closeLabel="关闭发布提示" className="publish-guide-dialog" onClose={persistence.cancelGuidePublish}>
        <div className="publish-guide-form">
          <p>{persistence.guidePublishWarning.message}</p>
          <div className="publish-guide-actions">
            <button type="button" className="btn secondary" disabled={!!busy} onClick={persistence.cancelGuidePublish}>返回修改</button>
            <button type="button" className="btn primary" disabled={!!busy} onClick={persistence.confirmGuidePublish}>确认发布</button>
          </div>
        </div>
      </MatrixDialog>}
      <h1 className="sr-only">阵容构建器</h1>
      <EditorNotices ownerMode={ownerMode} params={params} state={state} workspace={workspace}
        source={source} persistence={persistence} board={board} publishOriginal={publishOriginal}
        guidePublished={guidePublished} matchesPublicBoard={matchesPublicBoard} pendingLabel={pendingLabel} priorGuideCopy={priorGuideCopy} />
      <fieldset className="editor-lock" disabled={initializingPlayer || !!busy || !!restore || !!pendingOpen} aria-busy={initializingPlayer || !!busy}>
      <EditorToolbar selectStage={board.selectStage} ownerMode={ownerMode} canPublish={canPublish} guideTarget={guideTarget}
        publishOriginal={offerOriginalPublish} canEditShared={canEditShared} guideBoardSource={guideBoardSource} state={state} workspace={workspace}
        persistence={persistence} backupInput={backupInput} setShowPoster={setShowPoster} setPublishGuideOpen={setPublishGuideOpen} />

      <div className={"workspace" + (matrixMode ? " matrix-workspace" : "") + (quickOpen ? " has-quick-import" : "")}
        data-editor-tool={mobileTool} data-replacing={mobileReplace || undefined}>
        <div className="workspace-main">
          <EditorBoardArea ownerMode={ownerMode} conditionCount={conditionCount} state={state}
            workspace={workspace} board={board} open={open} />
          <EditorShelf workspace={workspace} board={board} dossier={dossier} />
        </div>
        <EditorWorkspaceSide ownerMode={ownerMode} state={state} workspace={workspace} board={board}
          persistence={persistence} dossier={dossier} noteField={noteField} />
      </div>
      {publishGuideOpen && <PublishGuideDialog team={draftTeam} save={() => save()} onClose={() => setPublishGuideOpen(false)} />}
      {notesOpen && <MatrixDialog title="阵容备注" closeLabel="关闭阵容备注" className="editor-notes-dialog" onClose={() => setNotesOpen(false)}>
        {noteField}
      </MatrixDialog>}
      {conditionsOpen && <EditorConditions key={draftTeam.id} team={draftTeam} rows={conditions} sharedRows={sharedConditions}
        context={context} onChangeShared={canEditShared ? next => commit(prev => ({ ...prev, guideConditions: next })) : undefined}
        onChange={next => commit(prev => ({ ...prev, conditions: next }))} onClose={() => setConditionsOpen(false)} />}
      <details className="editor-shortcuts">
        <summary>快捷键</summary>
        <ul>
          <li><kbd>Ctrl+S</kbd> {ownerMode ? "保存到云端" : "保存"}</li>
          <li><kbd>Ctrl+Z</kbd> 撤销</li>
          <li><kbd>Ctrl+Shift+Z</kbd> 重做</li>
          <li><kbd>Esc</kbd> 取消选择</li>
          <li><kbd>1</kbd>–<kbd>3</kbd> 改星级</li>
          <li><kbd>Delete</kbd> 或右键移除</li>
        </ul>
      </details>
      </fieldset>
      {toast && (
        <div
          className={`toast is-${toast.kind}`}
          role={toast.kind === "error" ? "alert" : "status"}
        >
          {toast.kind === "error" ? (
            <TriangleAlert size={16} aria-hidden />
          ) : (
            <CircleCheck size={16} aria-hidden />
          )}
          <span>{toast.text}</span>
          <button
            type="button"
            className="btn ghost icon sm"
            aria-label="关闭提示"
            onClick={() => setToast(null)}
          >
            <X size={14} aria-hidden />
          </button>
        </div>
      )}
    </div></EditorArtContext.Provider>
  );
}
