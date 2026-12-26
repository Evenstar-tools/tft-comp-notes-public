import { useEffect, useMemo, useState } from "react";
import type { PositionStats } from "@/domain/position-stats";
import { Eraser, PanelTopClose, PanelTopOpen, ChevronDown } from "lucide-react";
import { unlockText } from "@/domain/unlocks";
import { comboRequirements, missingEmblems } from "@/domain/smeech-solver";
import { boardInstruments } from "@/domain/board-instruments";
import { mirrorBoard } from "@/domain/editor-arrangement";
import { season, traitMap, unitMap, unitLabel } from "@/data";
import { usedPopulation } from "@/domain/team";
import { boardStages, stageLabels, readTeamStage } from "@/domain/team-stages";
import { BoardPivots } from "../BoardPivots";
import { Board } from "../Board";
import { TeamStrip } from "../TeamStrip";
import { TraitTracker } from "../TraitTracker";
import { canReceiveEquipment } from "./editor-shared";
import type { EditorState } from "./useEditorState";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorPersistence } from "./useEditorPersistence";
import type { EditorBoard } from "./useEditorBoard";

export function EditorBoardArea({
  ownerMode, conditionCount, state, workspace, board, open,
}: {
  ownerMode: boolean;
  conditionCount: number;
  state: Pick<EditorState, "team" | "draftTeam" | "stage" | "commit">;
  workspace: Pick<EditorWorkspace,
    "collapsed" | "setCollapsed" | "population" | "mobileReplace" | "replaceHint" | "boardToolsRoot" |
    "boardToolsButton" | "boardToolsOpen" | "setBoardToolsOpen" | "quickTrigger" | "quickOpen" | "setQuickOpen" |
    "pivotTrigger" | "pivotsOpen" | "setPivotsOpen" | "setConditionsOpen" | "setDuelOpen" | "toggleReplace" | "previousImport" |
    "pieceId" | "traitFocus" | "counts" | "browserFilters" | "toggleTrait" | "targeting" | "restoreBoardToolFocus" |
    "replacementUnit" | "replacementBlocked" | "pieceUnit" | "setReplacement" | "setMobileReplace">;
  board: Pick<EditorBoard,
    "assignEmblem" | "reuseStage" | "selectStage" | "clearBoard" | "onCell" | "movePieceTo" | "moveEquipmentTo" | "switchBoardAlternate" |
    "splitBoardAlternate" | "moveInstrumentTo" | "selectInstrument" | "dropUnit" | "removePiece" | "replaceSelected">;
  open: EditorPersistence["open"];
}) {
  const { team, draftTeam, stage } = state;
  const [positionStats, setPositionStats] = useState<PositionStats | null>();
  useEffect(() => {
    // Only the editor downloads this versioned chunk. Never block board actions on it.
    const set = /^s(\d+)-live-/.exec(season.id)?.[1];
    if (!set) return;
    void import("@/data/position-stats.json").then(({ default: stats }) => {
      if (stats.set === "TFTSet" + set) setPositionStats(stats);
    }).catch(() => setPositionStats(null));
  }, []);
  const mirrored = useMemo(() => team.pieces.length
    ? mirrorBoard(team, boardInstruments(team.pieces, season, team.instrumentPositions)) : null, [team]);
  const plan = stage === (draftTeam.mainStage ?? "late") && team.comboPlan;
  const input = plan && comboRequirements(plan);
  const {
    collapsed, setCollapsed, population, mobileReplace, replaceHint, boardToolsRoot, boardToolsButton,
    boardToolsOpen, setBoardToolsOpen, quickTrigger, quickOpen, setQuickOpen, pivotTrigger, pivotsOpen,
    setPivotsOpen, setConditionsOpen, toggleReplace, previousImport, pieceId, traitFocus, counts, browserFilters,
    toggleTrait, targeting, restoreBoardToolFocus, replacementUnit, replacementBlocked, pieceUnit, setReplacement, setMobileReplace,
  } = workspace;
  const {
    selectStage, clearBoard, onCell, movePieceTo, moveEquipmentTo, switchBoardAlternate, splitBoardAlternate,
    moveInstrumentTo, selectInstrument, dropUnit, removePiece, replaceSelected,
  } = board;
  return <>
          <section className={`board-panel${collapsed ? " is-collapsed" : ""}`}>
            <header className="panel-head">
              <h2>
                站位
                <span className="count">{population} 人口</span>
                {population !== team.pieces.length && <small className="piece-count">{team.pieces.length} 枚</small>}
              </h2>
              <div className="editor-stages" role="group" aria-label="棋盘阶段">
                {boardStages.map(option => {
                  const size = usedPopulation(readTeamStage(draftTeam, option).pieces);
                  return <button key={option} type="button" aria-pressed={stage === option}
                    aria-label={stageLabels[option]} title={size ? `${stageLabels[option]} · ${size} 人口` : `${stageLabels[option]} · 空棋盘`}
                    onClick={() => selectStage(option)}>
                    {stageLabels[option]}{size > 0 && <span aria-hidden="true">{size}</span>}
                  </button>;
                })}
              </div>
              {mobileReplace && <span className="panel-hint">{replaceHint}</span>}
              <div className="editor-board-tools" ref={boardToolsRoot}>
                <button ref={boardToolsButton} type="button" className="btn secondary sm editor-board-tools-trigger"
                  aria-label="更多棋盘操作" aria-controls="editor-board-tools-panel" aria-expanded={boardToolsOpen}
                  onClick={() => setBoardToolsOpen(!boardToolsOpen)}>更多<ChevronDown size={12} aria-hidden /></button>
                <div className="editor-board-tools-panel" id="editor-board-tools-panel" data-mobile-open={boardToolsOpen || undefined}>
                  <button ref={quickTrigger} type="button" className="btn secondary sm quick-trigger" aria-expanded={quickOpen} aria-controls="quick-import" onClick={() => {
                    setBoardToolsOpen(false);
                    setPivotsOpen(false);
                    setQuickOpen(!quickOpen);
                    if (!quickOpen) requestAnimationFrame(() => {
                      const panel = document.getElementById("quick-import");
                      panel?.querySelector<HTMLElement>("textarea, input")?.focus({ preventScroll: true });
                      panel?.scrollIntoView({ block: "nearest" });
                    });
                  }}>快速导入</button>
                  {ownerMode && <button ref={pivotTrigger} type="button" className="btn secondary sm pivot-trigger" aria-controls="board-pivots" aria-expanded={pivotsOpen}
                    onClick={() => {
                      setBoardToolsOpen(false);
                      if (!pivotsOpen) { setCollapsed(false); setQuickOpen(false); }
                      setPivotsOpen(!pivotsOpen);
                    }}>找转阵</button>}
                  <button type="button" className="btn secondary sm" aria-haspopup="dialog"
                    onClick={() => { setBoardToolsOpen(false); workspace.setDuelOpen(true); }}>双棋盘对位</button>
                  <button type="button" className="btn secondary sm editor-conditions-trigger" aria-haspopup="dialog"
                    onClick={() => { setBoardToolsOpen(false); setConditionsOpen(true); }}>定阵条件{conditionCount ? <span aria-hidden>{conditionCount}</span> : null}</button>
                  <div className="editor-stage-actions" role="group" aria-label="当前阶段操作">
                    {mirrored && <button type="button" className="btn secondary sm"
                      onClick={() => {
                        setCollapsed(false);
                        setBoardToolsOpen(false);
                        state.commit(() => mirrored);
                      }}>左右镜像</button>}
                    {boardStages.map(from => from !== stage && readTeamStage(draftTeam, from).pieces.length > 0 &&
                      <button key={from} type="button" className="btn secondary sm"
                        onClick={() => {
                          setCollapsed(false);
                          setBoardToolsOpen(false);
                          board.reuseStage(from);
                        }}>复制{stageLabels[from]}到{stageLabels[stage]}</button>)}
                    <button type="button" className="btn ghost sm stage-swap" disabled={!population}
                      aria-pressed={mobileReplace} onClick={() => { setBoardToolsOpen(false); toggleReplace(); }}>{mobileReplace ? "取消换人" : "换人"}</button>
                    <button type="button" className="btn ghost sm tb-stage-clear" disabled={!team.pieces.length}
                      onClick={() => { setBoardToolsOpen(false); clearBoard(); }} title={`清空${stageLabels[stage]}棋盘，可撤销`}>
                      <Eraser size={15} aria-hidden />清空棋盘
                    </button>
                  </div>
                  <button
                    type="button"
                    className="btn ghost icon sm editor-collapse-board"
                    onClick={() => { setBoardToolsOpen(false); setCollapsed(!collapsed); setPivotsOpen(false); }}
                    aria-label={collapsed ? "展开棋盘" : "收起棋盘"}
                    title={collapsed ? "展开棋盘" : "收起棋盘"}
                  >
                    {collapsed ? <PanelTopOpen size={15} aria-hidden /> : <PanelTopClose size={15} aria-hidden />}
                    <span>{collapsed ? "展开棋盘" : "收起棋盘"}</span>
                  </button>
                </div>
              </div>
            </header>
            {plan && input && <div className="combo-check" aria-label="组合条件">
              <strong>已开 {counts.filter(t => t.active && t.thresholds.some(level => level > 1)).length} 项 · 目标 {plan.target}</strong>
              {input.crown && <span>冠冕 +1</span>}
              {input.medleyGroup && <a href={"/traits/medley?group=" + input.medleyGroup}>合奏第 {input.medleyGroup} 组</a>}
              {!!input.unlockedUnitIds.length && <small>已解锁 {input.unlockedUnitIds.map(id => unitMap.get(id)?.name).join("、")}</small>}
              {missingEmblems(team.pieces, input.emblems).map((traitId, index) => {
                const item = "emblem-" + traitId;
                const holders = team.pieces.filter(piece => !unitMap.get(piece.unitId)?.traits.includes(traitId) &&
                  !piece.items.includes(item) && canReceiveEquipment(item, piece));
                return <label key={traitId + index}>{traitMap.get(traitId)?.name}纹章
                  <select value="" disabled={!holders.length} onChange={event => board.assignEmblem(traitId, event.target.value)}>
                    <option value="" disabled>{holders.length ? "分配给…" : "暂无合适棋子"}</option>
                    {holders.map(piece => <option key={piece.instanceId} value={piece.instanceId}>{unitMap.get(piece.unitId)?.name}</option>)}
                  </select>
                </label>;
              })}
            </div>}
            {previousImport && previousImport.id !== team.id && <button type="button" className="btn ghost sm quick-previous"
              onClick={() => open(previousImport, "已打开上一草稿")}>打开上一草稿</button>}
            {collapsed ? (
              <TeamStrip pieces={team.pieces} selectedId={pieceId} relatedPieceIds={traitFocus?.pieceIds} onSelect={onCell} />
            ) : (
              <div className={"board-layout" + (pivotsOpen ? " with-pivots" : "")}>
                {pivotsOpen ? <BoardPivots pieces={team.pieces} onClose={() => {
                  setPivotsOpen(false); restoreBoardToolFocus(pivotTrigger.current);
                }} /> : <div className="tracker-col">
                  <TraitTracker counts={counts} selectedTraitIds={browserFilters.traitIds}
                    focusTraitIds={traitFocus?.traitIds} onToggleTrait={toggleTrait} compact />
                </div>}
                <div className="board-col">
                  <Board
                    key={team.id + stage}
                    positionStats={positionStats}
                    pieces={team.pieces}
                    instrumentPositions={team.instrumentPositions}
                    managerSpotlight={counts.some(trait => trait.id === "manager" && trait.active)}
                    selectedId={pieceId}
                    relatedPieceIds={traitFocus?.pieceIds}
                    targeting={targeting}
                    onCell={onCell}
                    onMove={movePieceTo}
                    onMoveEquipment={mobileReplace ? undefined : moveEquipmentTo}
                    canReceiveEquipment={canReceiveEquipment}
                    onSwitchAlternate={switchBoardAlternate}
                    onSplitAlternate={splitBoardAlternate}
                    onMoveInstrument={moveInstrumentTo}
                    onSelectInstrument={selectInstrument}
                    onDropUnit={mobileReplace ? undefined : dropUnit}
                    onRemove={removePiece}
                  />
                </div>
              </div>
            )}
          </section>
          {replacementUnit && <section className="editor-replace" aria-label="替换棋子">
            <div><strong>{mobileReplace ? "换下" : "棋盘已满，可替换"}{pieceUnit ? unitLabel(pieceUnit).base : "棋盘上的棋子"}</strong>
            <p>{replacementUnit.name}{unlockText(replacementUnit) && ` · 解锁：${unlockText(replacementUnit)}`}</p></div>
            <button type="button" className="btn secondary sm" disabled={replacementBlocked} onClick={replaceSelected}>确认替换</button>
            <button type="button" className="btn ghost sm" onClick={() => { setReplacement(null); setMobileReplace(false); }}>取消</button>
          </section>}
  </>;
}
