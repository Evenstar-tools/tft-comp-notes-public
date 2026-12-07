"use client";

import { useCallback, useRef, useState } from "react";
import { unitMap } from "@/data";
import { boardLevel } from "@/domain/guide-reading";
import { createOwnerStage, embeddedOwnerStageCount, maxOwnerStages, ownerStageIssues, type OwnerStage } from "@/domain/owner-guide-stages";
import type { Section } from "@/domain/document";
import { sectionTeams } from "@/domain/document-flow";
import type { Season, Team } from "@/domain/types";
import { Board } from "./Board";
import { EditorArtContext } from "./GameIconImage";
import { editorArt } from "./editor-art";
import { OwnerGuideRosterPicker } from "./OwnerGuideRosterPicker";
import { PieceEditor } from "./editor/PieceEditor";
import { canReceiveEquipment } from "./editor/editor-shared";
import { useEditorBoard } from "./editor/useEditorBoard";
import { useEditorState } from "./editor/useEditorState";
import { useEditorWorkspace } from "./editor/useEditorWorkspace";
import "./editor-workspace.css";

const noParams = new URLSearchParams();
const levels = Array.from({ length: 11 }, (_, index) => index + 1);

function StageEditor({ initial, section, data, apply, cancel }: {
  initial: OwnerStage; section: Section; data: Season;
  apply: (stage: OwnerStage) => void; cancel: () => void;
}) {
  const [row, setRow] = useState(initial);
  const [seed] = useState<Team>(() => ({
    id: initial.teamId, name: initial.name, pieces: initial.pieces, instrumentPositions: initial.instrumentPositions,
    flexSlots: sectionTeams(section).find(board => board.id === initial.teamId)?.flexSlots,
    category: section.category, updatedAt: "", revision: 0, notes: "",
  }));
  const [message, setMessage] = useState("");
  const [tool, setTool] = useState<"units" | "equipment">("units");
  const state = useEditorState(true, () => {}, seed);
  const workspace = useEditorWorkspace(noParams, state.team);
  const busyRef = useRef(false);
  const notify = useCallback(({ text }: { text: string }) => setMessage(text), []);
  const board = useEditorBoard(state, workspace, null, { busyRef, notify });
  const edited = { ...row, pieces: state.team.pieces, instrumentPositions: state.team.instrumentPositions };
  const issues = ownerStageIssues(section, edited, data);
  return <div className="owner-guide-fields">
    <div className="owner-guide-row">
      <label>盘名<input value={row.name} maxLength={120} onChange={event => setRow({ ...row, name: event.target.value })} /></label>
      <label>人口<select aria-label="人口" value={row.population} onChange={event => setRow({ ...row, population: Number(event.target.value) })}>
        {levels.map(level => <option key={level} value={level}>{level} 级</option>)}
      </select></label>
    </div>
    <label className="owner-guide-check"><input type="checkbox" checked={row.stats} onChange={event => setRow({ ...row, stats: event.target.checked })} />接入每日战绩</label>
    <EditorArtContext.Provider value={editorArt}><div className="owner-stage-workspace editor">
      <div className="owner-stage-board">
        <div className="owner-guide-actions">
          <strong>{workspace.population} 名棋子</strong>
          <button type="button" disabled={!state.history.length} onClick={state.undo}>撤销</button>
          <button type="button" disabled={!state.future.length} onClick={state.redo}>重做</button>
        </div>
        <Board data={data} pieces={edited.pieces} flexSlots={state.team.flexSlots} instrumentPositions={edited.instrumentPositions}
          selectedId={workspace.pieceId} targeting={workspace.targeting} onCell={(position, piece) => {
            board.onCell(position, piece);
            if (piece) setTool("equipment");
          }} onMove={board.movePieceTo} onMoveEquipment={board.moveEquipmentTo}
          canReceiveEquipment={canReceiveEquipment} onSwitchAlternate={board.switchBoardAlternate}
          onSplitAlternate={board.splitBoardAlternate} onMoveInstrument={board.moveInstrumentTo} onSelectInstrument={board.selectInstrument}
          onDropUnit={board.dropUnit} onRemove={board.removePiece} />
      </div>
      <div className="owner-stage-tools">
        <div className="owner-guide-actions" role="group" aria-label="过渡盘工具">
          <button type="button" aria-pressed={tool === "units"} onClick={() => setTool("units")}>棋子</button>
          <button type="button" aria-pressed={tool === "equipment"} onClick={() => setTool("equipment")}>星级 / 配装</button>
        </div>
        {tool === "units" ? <OwnerGuideRosterPicker add={board.addUnit} /> : workspace.piece && workspace.pieceUnit ?
          <PieceEditor key={workspace.piece.instanceId} piece={workspace.piece} onChange={board.changePiece}
            onCraft={board.confirmCraft} onRemove={board.removeSelected} /> : <p>选中盘上的棋子后可配装。</p>}
        {workspace.wantedForm && <div className="owner-guide-actions">
          <button type="button" onClick={() => board.resolveForm(workspace.wantedForm!)}>切换为{unitMap.get(workspace.wantedForm)?.name}</button>
          <button type="button" onClick={() => workspace.setWantedForm(null)}>取消切换</button>
        </div>}
      </div>
    </div></EditorArtContext.Provider>
    {message && <small role="status">{message}</small>}
    {!!issues.length && <ul className="owner-guide-issues" aria-label="过渡盘检查">
      {issues.map(({ severity, message }, index) => <li key={index} data-severity={severity}>{message}</li>)}
    </ul>}
    <div className="owner-guide-actions">
      <button type="button" onClick={cancel}>返回过渡盘列表</button>
      <button type="button" className="owner-page-primary" disabled={!row.name.trim()} onClick={() => apply(edited)}>应用到本页</button>
    </div>
  </div>;
}

export function OwnerGuideStageFields({ rows, repositoryIds, parent, section, data, pending = [], startNew, change }: {
  rows: OwnerStage[]; repositoryIds: string[]; parent: Team; section: Section; data: Season;
  pending?: OwnerStage[]; startNew?: boolean; change: (stages: OwnerStage[]) => void;
}) {
  const [editing, setEditing] = useState<OwnerStage>();
  const [creating, setCreating] = useState(!!startNew);
  const [population, setPopulation] = useState(Math.max(1, boardLevel(section, parent) - 1));
  const [copy, setCopy] = useState(true);
  const count = rows.length + embeddedOwnerStageCount(parent);
  const full = count >= maxOwnerStages;
  if (editing) return <StageEditor key={editing.teamId} initial={editing} section={section} data={data} cancel={() => setEditing(undefined)}
    apply={stage => {
      change(rows.some(row => row.teamId === stage.teamId) ? rows.map(row => row.teamId === stage.teamId ? stage : row) : [...rows, stage]);
      setEditing(undefined);
    }} />;
  return <div className="owner-guide-fields">
    <p>{count} / {maxOwnerStages} 张过渡盘</p>
    {!!rows.length && <ul className="owner-guide-list" aria-label="当前主线的过渡盘">
      {rows.map(row => <li key={row.teamId}>
        <button type="button" onClick={() => setEditing(row)}>{row.population}级 · {row.name}<small>{row.stats ? "每日战绩已选" : "每日战绩关闭"}</small></button>
        {!repositoryIds.includes(row.teamId) && <button type="button" aria-label={"移除过渡盘 " + row.name}
          onClick={() => change(rows.filter(entry => entry.teamId !== row.teamId))}>移除</button>}
      </li>)}
    </ul>}
    {!!pending.length && <div className="owner-guide-pending">
      <p>线上过渡盘与仓库更新有冲突。</p>
      {pending.map(row => <button type="button" key={row.teamId} disabled={full && !rows.some(entry => entry.teamId === row.teamId)}
        onClick={() => setEditing(row)}>核对{row.name}</button>)}
    </div>}
    {!full && (creating ? <>
      <div className="owner-guide-row">
        <label>新增过渡盘人口<select aria-label="新增过渡盘人口" value={population} onChange={event => setPopulation(Number(event.target.value))}>
          {levels.map(level => <option key={level} value={level}>{level} 级</option>)}
        </select></label>
        <label>从哪里起步<select aria-label="从哪里起步" value={copy ? "copy" : "empty"} onChange={event => setCopy(event.target.value === "copy")}>
          <option value="copy">从当前主盘复制</option><option value="empty">从空盘起步</option>
        </select></label>
      </div>
      <button type="button" className="owner-page-primary" onClick={() => {
        setEditing(createOwnerStage(parent, "过渡盘", population, copy));
        setCreating(false);
      }}>开始摆盘</button>
    </> : <button type="button" onClick={() => setCreating(true)}>新增过渡盘</button>)}
  </div>;
}
