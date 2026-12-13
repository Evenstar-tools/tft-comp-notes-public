import { ChevronDown } from "lucide-react";
import { feishuSection, manageLink } from "@/domain/links";
import { unitMap } from "@/data";
import { akaliForms, mixedForms, usedPopulation } from "@/domain/team";
import type { Team } from "@/domain/types";
import { storeGuideBoardSource } from "../guide-board-transfer";
import { same } from "./editor-shared";
import type { EditorState } from "./useEditorState";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorSource } from "./useEditorSource";
import type { EditorPersistence } from "./useEditorPersistence";
import type { EditorBoard } from "./useEditorBoard";

export function EditorNotices({
  ownerMode, params, state, workspace, source, persistence, board, publishOriginal,
  guidePublished, matchesPublicBoard, pendingLabel, priorGuideCopy,
}: {
  ownerMode: boolean;
  params: Pick<URLSearchParams, "get">;
  state: Pick<EditorState, "team" | "draftTeam" | "draftRef">;
  workspace: Pick<EditorWorkspace, "selectedId" | "selected" | "setSelectedId" | "wantedForm" | "setWantedForm">;
  source: EditorSource;
  persistence: Pick<EditorPersistence,
    "known" | "dirty" | "busy" | "restore" | "discardDraft" | "activate" |
    "draftChecked" | "playerGuideCopy" | "run" | "save" | "finishImport" | "pendingOpen" | "setPendingOpen" | "open" |
    "incomingUnitId" | "incomingTeamId" | "incomingTeam" | "pendingTeam" | "saved" | "handledTeam" | "receipt">;
  board: Pick<EditorBoard, "resetGuideBoard" | "resolveForm">;
  publishOriginal: boolean;
  guidePublished: boolean;
  matchesPublicBoard: boolean;
  pendingLabel: string;
  priorGuideCopy?: { team: Team; verified: boolean };
}) {
  const { team, draftTeam, draftRef } = state;
  const { selectedId, selected, setSelectedId, wantedForm, setWantedForm } = workspace;
  const {
    guideBoardSource, sourceOpen, setSourceOpen, setGuideBoardSource,
    copyQuery, copyError, setRetryCopy, importKey, incomingDraft, handledImport, guideBoardId, comboOrigin,
  } = source;
  const {
    known, dirty, busy, restore, discardDraft, activate,
    draftChecked, playerGuideCopy, run, save, finishImport, pendingOpen, setPendingOpen, open,
    incomingUnitId, incomingTeamId, incomingTeam, pendingTeam, saved, handledTeam, receipt,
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
            : known && !dirty ? guideBoardSource.restoredPlayerTeam ? "· 已恢复本机站位" : "已保存在本机"
            : "本地草稿"}</small>
        </div>
        <button type="button" className="btn ghost editor-guide-source-toggle" aria-label="棋盘来源" aria-expanded={sourceOpen}
          aria-controls="editor-guide-source-actions" onClick={() => setSourceOpen(!sourceOpen)}>棋盘来源<ChevronDown size={16} aria-hidden /></button>
        <div className="editor-guide-source-actions" id="editor-guide-source-actions">
          {priorGuideCopy && <button type="button" className="btn secondary sm" disabled={!!busy} onClick={() => {
            const { team: copy, verified } = priorGuideCopy;
            if (!verified && !window.confirm(
              "同名云端阵容「" + copy.name + "」无法核实来源。将它作为「" + guideBoardSource.title +
              "」的副本继续编辑？发布时会更新这张原棋盘。"
            )) return;
            const source = { ...guideBoardSource, draftId: copy.id, published: undefined, publishError: undefined };
            storeGuideBoardSource(source);
            setGuideBoardSource(source);
            activate(copy, "已带入云端副本");
          }}>{priorGuideCopy.verified ? "使用已存副本" : "核对同名副本"}</button>}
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
      {importKey && incomingDraft && handledImport.current !== importKey && draftChecked && (restore || dirty) && (
        <div className="banner flow-banner" role="status">
          <span>有未保存的阵容「{(restore ?? team).name}」。{playerGuideCopy ? "带入后会打开已保存的本机站位。" : "带入后会另建一份草稿。"}</span>
          <button type="button" className="btn secondary sm" disabled={!!busy} onClick={() => run("save", async () => { await save(restore ?? draftTeam); finishImport(incomingDraft); })}>保存当前并带入{guideBoardId || copyQuery ? "棋盘" : "组合"}</button>
          <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => finishImport(null)}>留在当前阵容</button>
        </div>
      )}
      {comboOrigin && <div className="flow-actions editor-entry"><a href={comboOrigin}>{comboOrigin.startsWith("/guides/") ? "返回所读棋盘" : "返回凑羁绊"}</a></div>}
      {pendingOpen && <div className="banner flow-banner" role="status">
        <span>「{(restore ?? team).name}」尚未保存。要切换到「{pendingOpen.team.name}」吗？</span>
        <button type="button" className="btn secondary sm" disabled={!!busy} onClick={() => run("save", async () => {
          await save(restore ?? draftRef.current); activate(pendingOpen.team, pendingOpen.message);
        })}>保存当前并切换</button>
        <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => activate(pendingOpen.team, pendingOpen.message)}>放弃当前修改并切换</button>
        <button type="button" className="btn ghost sm" disabled={!!busy} onClick={() => setPendingOpen(null)}>继续编辑当前阵容</button>
      </div>}
      {restore && (
        <div className="banner">
          <span>
            发现上次没保存的本地草稿「{restore.name}」
            <small>{usedPopulation(restore.pieces)} 人口</small>
          </span>
          <button type="button" className="btn secondary sm" onClick={() => {
            if (open(restore, "已恢复本地草稿") && incomingUnitId && unitMap.has(incomingUnitId)) setSelectedId(incomingUnitId);
          }}>
            恢复草稿
          </button>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => discardDraft()}
          >
            丢弃
          </button>
        </div>
      )}
      {incomingTeamId && saved && !incomingTeam && <p className="inline-error" role="alert">原阵容已删除或当前账号无权查看。</p>}
      {pendingTeam && incomingTeam && (
        <div className="banner flow-banner">
          <span>待打开「{incomingTeam.name}」{restore || dirty ? "，请先恢复并保存草稿，或明确丢弃当前修改。" : ""}</span>
          <button type="button" className="btn secondary sm" disabled={!!restore || !!busy} onClick={() => {
            if (open(incomingTeam, "已打开原阵容")) handledTeam.current = incomingTeamId;
          }}>打开原阵容</button>
        </div>
      )}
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
        {(wantedForm ? [wantedForm] : akaliForms).map(id => <button type="button" className="btn secondary sm" key={id} disabled={!!busy || !!restore} onClick={() => resolveForm(id)}>使用{unitMap.get(id)?.name.split(" · ")[1]}</button>)}
        {wantedForm && <button type="button" className="btn ghost sm" onClick={() => setWantedForm(null)}>取消</button>}
      </div>}
  </>;
}
