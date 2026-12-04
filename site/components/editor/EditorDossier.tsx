import { CopyPlus, FileText } from "lucide-react";
import type { HeroItemSample, HeroItemSource } from "@/domain/hero-insights";
import { EditorUnitDetails } from "../EditorUnitDetails";
import { UnitDetails } from "../UnitBrowser";
import { PieceEditor } from "./PieceEditor";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorBoard } from "./useEditorBoard";

export function EditorDossier({
  workspace, board, commonItems, gearSource,
}: {
  workspace: Pick<EditorWorkspace, "piece" | "matrixMode" | "rightPane" | "setRightPane" | "pieceUnit" | "selected" | "inTeam" | "setNotesOpen">;
  board: Pick<EditorBoard, "changePiece" | "confirmCraft" | "removeSelected" | "addUnit">;
  commonItems: Record<string, HeroItemSample[]>;
  gearSource: HeroItemSource;
}) {
  const { piece, matrixMode, rightPane, setRightPane, pieceUnit, selected, inTeam, setNotesOpen } = workspace;
  const { changePiece, confirmCraft, removeSelected, addUnit } = board;
  return <>
    {piece && !matrixMode && <div className="editor-detail-tabs" role="group" aria-label="所选棋子">
      <button type="button" aria-pressed={rightPane === "equipment"} onClick={() => setRightPane("equipment")}>配装</button>
      <button type="button" aria-pressed={rightPane === "details"} onClick={() => setRightPane("details")}>资料</button>
    </div>}
    {piece && pieceUnit && (
      <div hidden={!matrixMode && rightPane !== "equipment"}>
      <PieceEditor
        key={piece.instanceId}
        piece={piece}
        commonItems={commonItems[piece.unitId]}
        gearSource={matrixMode ? undefined : gearSource}
        onChange={changePiece}
        onCraft={confirmCraft}
        onRemove={removeSelected}
      />
      </div>
    )}
    {(!piece || matrixMode || rightPane === "details") && (
      !matrixMode && selected
        ? <EditorUnitDetails key={selected.id} unit={selected}
            onAdd={!piece && !inTeam.has(selected.id) ? () => addUnit(selected.id) : undefined} />
        : <UnitDetails unit={selected} embedded={!!pieceUnit} inTeam={!!selected && inTeam.has(selected.id)} />
    )}
    {!matrixMode && <div className="editor-dossier-actions">
      {piece && rightPane === "equipment" && <button type="button" className="btn ghost sm" onClick={() => addUnit(piece.unitId)}>
        <CopyPlus size={14} aria-hidden />加入同名棋子
      </button>}
      <button type="button" className="btn ghost sm editor-notes-trigger" aria-haspopup="dialog" onClick={() => setNotesOpen(true)}>
        <FileText size={14} aria-hidden />阵容备注
      </button>
    </div>}
  </>;
}
