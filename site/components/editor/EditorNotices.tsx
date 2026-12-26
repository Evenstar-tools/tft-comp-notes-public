import { ChevronDown } from "lucide-react";
import { feishuSection, manageLink } from "@/domain/links";
import { unitMap } from "@/data";
import { akaliForms, mixedForms } from "@/domain/team";
import { same } from "./editor-shared";
import type { EditorState } from "./useEditorState";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorSource } from "./useEditorSource";
import type { EditorPersistence } from "./useEditorPersistence";
import type { EditorBoard } from "./useEditorBoard";

export function EditorNotices({
  ownerMode, params, state, workspace, source, persistence, board, publishOriginal,
  guidePublished, matchesPublicBoard, pendingLabel,
}: {
  ownerMode: boolean;
  params: Pick<URLSearchParams, "get">;
  state: Pick<EditorState, "team" | "draftTeam" | "draftRef">;
  workspace: Pick<EditorWorkspace, "selectedId" | "selected" | "wantedForm" | "setWantedForm">;
  source: EditorSource;
  persistence: Pick<EditorPersistence,
    "known" | "dirty" | "busy" | "activate" | "run" | "save" | "pendingOpen" | "setPendingOpen" |
    "incomingUnitId" | "incomingTeamId" | "incomingTeam" | "saved" | "receipt">;
  board: Pick<EditorBoard, "resetGuideBoard" | "resolveForm">;
  publishOriginal: boolean;
  guidePublished: boolean;
  matchesPublicBoard: boolean;
  pendingLabel: string;
}) {
  const { team, draftTeam, draftRef } = state;
  const { selectedId, selected, wantedForm, setWantedForm } = workspace;
  const {
    guideBoardSource, sourceOpen, setSourceOpen, copyQuery, copyError, setRetryCopy, incomingDraft, comboOrigin,
  } = source;
  const {
    known, dirty, busy, activate, run, save, pendingOpen, setPendingOpen, incomingUnitId, incomingTeamId, incomingTeam, saved, receipt,
  } = persistence;
  const { resetGuideBoard, resolveForm } = board;
  return <>
      {guideBoardSource && <div className="editor-guide-source" data-mobile-open={sourceOpen || undefined}>
        <div className="editor-guide-source-title">
          <strong>{publishOriginal ? "发布到" : "来自"}{guideBoardSource.title}</strong>
          <small aria-live="polite">{publishOriginal
            ? guideBoardSource.publishError ? "发布未完成" : guidePublished ? "已发布到原棋盘"
              : guideBoardSource.target?.boardOverrideConflict ? "原盘有冲突，请核对再发布"
              : matchesPublicBoard ? "与当前公开棋盘一致" : pendingLabel
            : ownerMode ? "仅编辑副本"
            : known && !dirty ? "已保存在本机" : "未保存"}</small>
        </div>
        <button type="button" className="btn ghost editor-guide-source-toggle" aria-label="棋盘来源" aria-expanded={sourceOpen}
          aria-controls="editor-guide-source-actions" onClick={() => setSourceOpen(!sourceOpen)}>棋盘来源<ChevronDown size={16} aria-hidden /></button>
        <div className="editor-guide-source-actions" id="editor-guide-source-actions">
          {!(publishOriginal && guideBoardSource.publishError) && <a href={guideBoardSource.href}>返回原棋盘</a>}
          {!ownerMode && guideBoardSource.officialBoard && <button type="button" className="btn ghost sm" disabled={!!busy}
            onClick={resetGuideBoard}>重置为官方原盘</button>}
        </div>
      </div>}
      {publishOriginal && guideBoardSource?.publishError && <div className="banner" role="alert">
        <span>{!dirty && "云端副本已保存。"}{guideBoardSource.publishError}</span>
        <a href={guideBoardSource.href} target="_blank" rel="noreferrer">查看最新原盘 ↗</a>
      </div>}
      {copyQuery && copyError && <div className="banner" role="alert">{copyError}<button onClick={() => setRetryCopy(v => v + 1)}>重新读取棋盘</button></div>}
      {copyQuery && !incomingDraft && !copyError && <p role="status">正在读取所选发布棋盘…</p>}
      {comboOrigin && <div className="flow-actions editor-entry"><a href={comboOrigin}>{comboOrigin.startsWith("/guides/") ? "返回所读棋盘" : "返回凑羁绊"}</a></div>}
      {pendingOpen && <div className="banner flow-banner" role="status">
        <span>「{team.name}」尚未保存。要切换到「{pendingOpen.team.name}」吗？</span>
        <button type="button" className="btn secondary sm" disabled={!!busy} onClick={() => run("save", async () => {
          await save(draftRef.current); activate(pendingOpen.team, pendingOpen.message, pendingOpen.stage);
        })}>保存当前并切换</button>
        <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => activate(pendingOpen.team, pendingOpen.message, pendingOpen.stage)}>放弃当前修改并切换</button>
        <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => setPendingOpen(null)}>继续编辑当前阵容</button>
      </div>}
      {incomingTeamId && saved && !incomingTeam && <p className="inline-error" role="alert">原阵容已删除或当前账号无权查看。</p>}
      {incomingUnitId && selectedId === incomingUnitId && selected && (
        <div className="flow-actions editor-entry">
          <a href={params.get("from")?.startsWith("/heroes?") ? params.get("from")! : "/heroes?unit=" + encodeURIComponent(selected.id)}>返回英雄资料</a>
        </div>
      )}
      {receipt && same(receipt, draftTeam) && (
        <div className="banner flow-banner" role="status">
          <span>飞书已写入并核验</span>
          <a href={feishuSection(receipt.sectionId)} target="_blank" rel="noreferrer">查看飞书</a>
          <a href={manageLink(receipt.sectionId)}>发布预览</a>
        </div>
      )}
      {(wantedForm || mixedForms(team.pieces)) && <div className="banner form-choice" role="alert">
        <span>{mixedForms(team.pieces) ? "这份旧阵容含两种阿卡丽，请选定一种形态。" : "阿卡丽已有另一形态。切换会保留场上阿卡丽的站位、星级和装备。"}</span>
        {(wantedForm ? [wantedForm] : akaliForms).map(id => <button type="button" className="btn secondary sm" key={id} disabled={!!busy} onClick={() => resolveForm(id)}>使用{unitMap.get(id)?.name.split(" · ")[1]}</button>)}
        {wantedForm && <button type="button" className="btn ghost sm" onClick={() => setWantedForm(null)}>取消</button>}
      </div>}
  </>;
}
