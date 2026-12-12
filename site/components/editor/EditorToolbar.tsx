import type { ChangeEvent, RefObject } from "react";
import { Copy, ImageDown, LoaderCircle, Plus, Redo2, Save, Send, Undo2, ChevronDown } from "lucide-react";
import { draftCategoryLabel, draftCategoryValue } from "@/domain/source-category-display";
import { season } from "@/data";
import { emptyTeam, mixedForms, teamText } from "@/domain/team";
import { stageLabels } from "@/domain/team-stages";
import { Popover } from "../Popover";
import { downloadBlob, exportTeamImage } from "../export-team";
import { trackToolAction } from "@/lib/analytics";
import { CATEGORIES } from "./editor-shared";
import { SaveState } from "./SaveState";
import type { EditorState } from "./useEditorState";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorSource } from "./useEditorSource";
import type { EditorPersistence } from "./useEditorPersistence";
import type { EditorBoard } from "./useEditorBoard";
import { EditorTeamList } from "./EditorTeamList";
import { EditorFeishuMenu } from "./EditorFeishuMenu";

export function EditorToolbar({
  ownerMode, canPublish, guideTarget, guideBoardSource, publishOriginal, canEditShared,
  state, workspace, persistence, backupInput, setShowPoster, setPublishGuideOpen, selectStage,
}: {
  ownerMode: boolean;
  canPublish: boolean;
  guideTarget: EditorSource["guideTarget"];
  guideBoardSource: EditorSource["guideBoardSource"];
  publishOriginal: boolean;
  canEditShared: boolean;
  selectStage: EditorBoard["selectStage"];
  state: EditorState;
  workspace: EditorWorkspace;
  persistence: EditorPersistence;
  backupInput: RefObject<HTMLInputElement | null>;
  setShowPoster: (open: boolean) => void;
  setPublishGuideOpen: (open: boolean) => void;
}) {
  const { team, draftTeam, lateBoard, teamRef, stageRef, commit, undo, redo, history, future } = state;
  const { commandRoot, commandButton, commandsOpen, setCommandsOpen } = workspace;
  const { busy, known, dirty, open, run, notify, saveNow, publishGuideNow } = persistence;
  const draftCategory = draftCategoryValue(team.category);
  const ownerSave = guideBoardSource ? "存云端副本" : "保存到云端";
  const retry = publishOriginal && !!guideBoardSource?.publishError && !dirty;
  const canOfferPublication = ownerMode && canPublish && lateBoard.pieces.length > 0;
  const saveBlocked = !!busy || !team.name.trim() || mixedForms(team.pieces);
  const teamNameField = {
    "aria-label": "阵容名称",
    value: team.name,
    maxLength: 80,
    onChange: (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const name = event.currentTarget.value.replace(/\r?\n/g, " ");
      commit(prev => ({ ...prev, name }));
    },
  };

  return (
      <div className="editor-toolbar">
        <div className="tb-group tb-identity">
          <input className="team-name-input" {...teamNameField} />
          <textarea className="team-name-input team-name-mobile" rows={2} {...teamNameField}
            onKeyDown={event => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                event.currentTarget.blur();
              }
            }} />
          <span className="select-field">
            <select
              aria-label="草稿分类"
              value={draftCategory}
              onChange={(event) =>
                commit((prev) => ({ ...prev, category: event.target.value }))
              }
            >
              {CATEGORIES.map((category) => (
                <option key={category} value={category}>{draftCategoryLabel(category)}</option>
              ))}
              {!CATEGORIES.includes(draftCategory) && <option value={draftCategory}>{draftCategoryLabel(draftCategory)}</option>}
            </select>
            <ChevronDown size={14} aria-hidden />
          </span>
          <SaveState busy={busy === "save"} dirty={dirty} saved={!!known && !dirty} copy={ownerMode && !!guideBoardSource} />
        </div>
        <div className="tb-commands" ref={commandRoot}>
        <button ref={commandButton} type="button" className="btn secondary tb-mobile-menu"
          aria-expanded={commandsOpen} aria-controls="editor-commands" onClick={() => setCommandsOpen(!commandsOpen)}>
          阵容菜单 <ChevronDown size={14} aria-hidden />
        </button>
        <div className="tb-command-panel" id="editor-commands" data-open={commandsOpen || undefined}
          onClick={event => {
            if (event.target instanceof Element && event.target.closest(".tb-board-actions button")) setCommandsOpen(false);
          }}>
        <div className="tb-group tb-board-actions">
          <button type="button" className="btn secondary" onClick={() => open(emptyTeam(), "已新建空阵容")}>
            <Plus size={15} aria-hidden />
            新建
          </button>
        </div>
        <div className="tb-group tb-menus">
          <EditorTeamList selectStage={selectStage} ownerMode={ownerMode} state={state} workspace={workspace}
            persistence={persistence} backupInput={backupInput} />
          <Popover label="导出" icon={<ImageDown size={15} aria-hidden />} align={ownerMode ? "end" : "start"}>
            {(close) => (
              <div className="menu">
                <button type="button" className="menu-item" disabled={!!busy || !draftTeam.pieces.length || mixedForms(draftTeam.pieces)}
                  onClick={() => { close(); setCommandsOpen(false); setShowPoster(true); }}>
                  <ImageDown size={16} aria-hidden />
                  <span className="menu-text"><strong>阵容一图流</strong></span>
                </button>
                <button
                  type="button"
                  className="menu-item"
                  disabled={!!busy || !team.pieces.length}
                  onClick={() =>
                    run("export", async () => {
                      const current = teamRef.current;
                      if (mixedForms(current.pieces)) throw new Error("请先为阿卡丽选择一种形态");
                      downloadBlob(await exportTeamImage(current), `${current.name}-${stageLabels[stageRef.current]}.png`);
                      if (!ownerMode) trackToolAction({ action: "editor_export_image", surface: "editor" });
                      close();
                      notify({ kind: "ok", text: "已下载棋盘图" });
                    })
                  }
                >
                  {busy === "export" ? <LoaderCircle size={16} className="spin" aria-hidden /> : <ImageDown size={16} aria-hidden />}
                  <span className="menu-text">
                    <strong>下载棋盘原图</strong>
                  </span>
                </button>
                <button
                  type="button"
                  className="menu-item"
                  disabled={!team.pieces.length || mixedForms(team.pieces)}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(
                        teamText(teamRef.current, season.units, season.traits, season.items),
                      );
                      if (!ownerMode) trackToolAction({ action: "editor_copy_text", surface: "editor" });
                      close();
                      notify({ kind: "ok", text: "阵容文字已复制。" });
                    } catch {
                      notify({ kind: "error", text: "浏览器没有允许写入剪贴板。" });
                    }
                  }}
                >
                  <Copy size={16} aria-hidden />
                  <span className="menu-text">
                    <strong>复制阵容文字</strong>
                  </span>
                </button>
                {ownerMode && canPublish && <EditorFeishuMenu state={state} persistence={persistence} />}
              </div>
            )}
          </Popover>
        </div>
        </div>
        </div>
        <div className="tb-group tb-history">
          <button type="button" className="btn ghost icon" disabled={!history.length} onClick={undo}
            title="撤销（Ctrl+Z）" aria-label="撤销">
            <Undo2 size={16} aria-hidden /><span>撤销</span>
          </button>
          <button type="button" className="btn ghost icon" disabled={!future.length} onClick={redo}
            title="重做（Ctrl+Shift+Z）" aria-label="重做">
            <Redo2 size={16} aria-hidden /><span>重做</span>
          </button>
        </div>
        <button type="button" className="btn primary tb-save" disabled={saveBlocked || (ownerMode && !!known && !dirty)}
          onClick={saveNow} title={ownerMode ? ownerSave + "（Ctrl+S）" : "保存到此浏览器（Ctrl+S）"}>
          {busy === "save" ? <LoaderCircle size={16} className="spin" aria-hidden /> : <Save size={16} aria-hidden />}
          {ownerMode ? ownerSave : "保存"}
        </button>
        {canOfferPublication && (state.stage !== "late" ? (
          <button type="button" className="btn secondary tb-publish-guide" disabled={!!busy}
            title="发布前请核对后期棋盘" onClick={() => selectStage("late")}>
            切到后期核对
          </button>
        ) : publishOriginal ? (
          <button type="button" className="btn secondary tb-publish-guide" disabled={saveBlocked}
            onClick={publishGuideNow} title={canEditShared && draftTeam.guideConditions !== undefined
              ? "保存云端副本，发布当前棋盘及整套攻略条件" : "保存云端副本，发布当前攻略的这张棋盘"}>
            <Send size={16} aria-hidden />{retry ? "重试发布" : "发布当前棋盘"}
          </button>
        ) : !guideTarget && (
          <button type="button" className="btn secondary tb-publish-guide" disabled={saveBlocked}
            onClick={() => setPublishGuideOpen(true)} title="用后期棋盘新建或更新网页攻略">
            <Send size={16} aria-hidden />发布成攻略
          </button>
        ))}
      </div>
  );
}
