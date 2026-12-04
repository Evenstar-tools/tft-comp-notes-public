import { Eraser, PanelTopClose, PanelTopOpen, ChevronDown } from "lucide-react";
import { unlockText } from "@/domain/unlocks";
import { unitLabel } from "@/data";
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
  state: Pick<EditorState, "team" | "draftTeam" | "stage">;
  workspace: Pick<EditorWorkspace,
    "collapsed" | "setCollapsed" | "population" | "mobileReplace" | "replaceHint" | "boardToolsRoot" |
    "boardToolsButton" | "boardToolsOpen" | "setBoardToolsOpen" | "quickTrigger" | "quickOpen" | "setQuickOpen" |
    "pivotTrigger" | "pivotsOpen" | "setPivotsOpen" | "setConditionsOpen" | "toggleReplace" | "previousImport" |
    "pieceId" | "traitFocus" | "counts" | "browserFilters" | "toggleTrait" | "targeting" | "restoreBoardToolFocus" |
    "replacementUnit" | "replacementBlocked" | "pieceUnit" | "setReplacement" | "setMobileReplace">;
  board: Pick<EditorBoard,
    "selectStage" | "clearBoard" | "onCell" | "movePieceTo" | "moveEquipmentTo" | "switchBoardAlternate" |
    "splitBoardAlternate" | "moveInstrumentTo" | "selectInstrument" | "dropUnit" | "removePiece" | "replaceSelected">;
  open: EditorPersistence["open"];
}) {
  const { team, draftTeam, stage } = state;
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
                  <button type="button" className="btn secondary sm editor-conditions-trigger" aria-haspopup="dialog"
                    onClick={() => { setBoardToolsOpen(false); setConditionsOpen(true); }}>定阵条件{conditionCount ? <span aria-hidden>{conditionCount}</span> : null}</button>
                  <div className="editor-stage-actions" role="group" aria-label="当前阶段操作">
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
