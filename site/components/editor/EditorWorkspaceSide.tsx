import { GameIconImage } from "../GameIconImage";
import type { ReactNode } from "react";
import { Plus } from "lucide-react";
import { stageLabels } from "@/domain/team-stages";
import { QuickImport } from "../QuickImport";
import { Stars } from "../Glyphs";
import { SelectionSheet } from "../UnitBrowser";
import { meaningful, cellName } from "./editor-shared";
import type { EditorState } from "./useEditorState";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorPersistence } from "./useEditorPersistence";
import type { EditorBoard } from "./useEditorBoard";

export function EditorWorkspaceSide({
  ownerMode, state, workspace, board, persistence, dossier, noteField,
}: {
  ownerMode: boolean;
  state: Pick<EditorState, "team" | "stage" | "draftRef" | "commit">;
  workspace: Pick<EditorWorkspace,
    "workspaceSide" | "quickOpen" | "setQuickOpen" | "setPieceSelection" | "setSelectedId" | "setWantedForm" |
    "setReplacement" | "setMobileReplace" | "restoreBoardToolFocus" | "quickTrigger" | "setPreviousImport" |
    "matrixMode" | "piece" | "pieceUnit" | "selected">;
  board: Pick<EditorBoard, "addUnit">;
  persistence: Pick<EditorPersistence, "busy" | "dirty" | "run" | "save" | "activate" | "setReceipt" | "notify">;
  dossier: ReactNode;
  noteField: ReactNode;
}) {
  const { team, stage, draftRef, commit } = state;
  const {
    workspaceSide, quickOpen, setQuickOpen, setPieceSelection, setSelectedId, setWantedForm, setReplacement,
    setMobileReplace, restoreBoardToolFocus, quickTrigger, setPreviousImport, matrixMode, piece, pieceUnit, selected,
  } = workspace;
  const { addUnit } = board;
  const { busy, dirty, run, save, activate, setReceipt, notify } = persistence;
  const sheetSummary: ReactNode = pieceUnit ? (
    <>
      <GameIconImage src={pieceUnit.image} alt="" width={32} height={32} decoding="async" />
      <span>
        <strong>{pieceUnit.name}</strong>
        <small>
          {cellName(piece!.position)}
        </small>
      </span>
      <Stars count={piece!.stars} />
    </>
  ) : selected ? (
    <>
      <GameIconImage src={selected.image} alt="" width={32} height={32} decoding="async" />
      <span>
        <strong>{selected.name}</strong>
        <small>{selected.cost} 费</small>
      </span>
    </>
  ) : undefined;


  return (
        <aside className="workspace-side" ref={workspaceSide}>
          {quickOpen ? <QuickImport activeStage={stageLabels[stage]} hasStagePieces={team.pieces.length > 0} allowCatalog={ownerMode}
            onFillStage={source => {
              commit(prev => ({ ...prev, pieces: source.pieces, instrumentPositions: source.instrumentPositions }));
              setPieceSelection(null); setSelectedId(null); setWantedForm(null); setReplacement(null); setMobileReplace(false);
              setQuickOpen(false); restoreBoardToolFocus(quickTrigger.current);
              notify({ kind: "ok", text: `已填入${stageLabels[stage]}棋盘，可撤销。` });
            }}
            dirty={dirty} busy={!!busy} onClose={() => {
            setQuickOpen(false);
            restoreBoardToolFocus(quickTrigger.current);
          }} onImport={draft => {
            void run("save", async () => {
              const current = draftRef.current;
              const prior = dirty ? await save(current) : current;
              setPreviousImport(meaningful(prior) ? prior : undefined);
              activate(draft, "已建立草稿");
              setQuickOpen(false); setReceipt(null);
              restoreBoardToolFocus(quickTrigger.current);
            });
          }} /> : <>
          {!matrixMode && <SelectionSheet
            key={piece ? piece.instanceId : "unit"}
            expandLabel={piece ? "星级 / 配装" : "查看资料"}
            summary={sheetSummary}
            action={
              !pieceUnit && selected ? (
                <button
                  type="button"
                  className="btn secondary sm"
                  onClick={() => addUnit(selected.id)}
                >
                  <Plus size={14} aria-hidden />
                  加入
                </button>
              ) : undefined
            }
            onClose={() => {
              setPieceSelection(null);
              setSelectedId(null);
            }}
          >
            {dossier}
          </SelectionSheet>}
          {matrixMode && <section className="team-notes"><details><summary>阵容备注</summary>{noteField}</details></section>}
          </>}
        </aside>
  );
}
