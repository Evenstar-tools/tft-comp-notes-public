import type { ReactNode } from "react";
import { UnitBrowser } from "../UnitBrowser";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorBoard } from "./useEditorBoard";

export function EditorShelf({
  workspace, board, dossier,
}: {
  workspace: Pick<EditorWorkspace,
    "matrixMode" | "mobileTool" | "setMobileTool" | "rightPane" | "setRightPane" | "setMobileReplace" |
    "setReplacement" | "setCollapsed" | "selected" | "selectedId" | "traitFocus" |
    "inTeam" | "teamStars" | "browserFilters" | "setBrowserFilters" | "piece">;
  board: Pick<EditorBoard, "selectUnit" | "addUnit" | "pickFromTray" | "showUnlock">;
  dossier: ReactNode;
}) {
  const {
    matrixMode, mobileTool, setMobileTool, rightPane, setRightPane, setMobileReplace, setReplacement,
    setCollapsed, selected, selectedId, traitFocus, inTeam, teamStars, browserFilters, setBrowserFilters, piece,
  } = workspace;
  const { selectUnit, addUnit, pickFromTray, showUnlock } = board;
  return <>
          {!matrixMode && <div className="editor-mobile-tools" role="group" aria-label="编辑面板">
            <button type="button" aria-pressed={mobileTool === "units"} onClick={() => setMobileTool("units")}>棋子</button>
            <button type="button" aria-pressed={mobileTool === "gear" && rightPane === "equipment"} onClick={() => {
              setRightPane("equipment"); setMobileTool("gear"); setMobileReplace(false); setReplacement(null);
            }}>配装</button>
            <button type="button" disabled={!selected} aria-pressed={mobileTool === "gear" && rightPane === "details"} onClick={() => {
              setRightPane("details"); setMobileTool("gear"); setMobileReplace(false); setReplacement(null);
            }}>资料</button>
            <button type="button" aria-pressed={mobileTool === "traits"} onClick={() => { setCollapsed(false); setMobileTool("traits"); setMobileReplace(false); setReplacement(null); }}>羁绊</button>
          </div>}
          <UnitBrowser
            selectedId={selectedId}
            relatedTrayUnitIds={traitFocus?.trayUnitIds}
            onSelect={selectUnit}
            onAdd={addUnit}
            onTrayPick={pickFromTray}
            onTrayDetails={showUnlock}
            inTeam={inTeam}
            starsInTeam={teamStars}
            filters={browserFilters}
            multiTrait
            onFiltersChange={setBrowserFilters}
            matrixDetails={matrixMode ? dossier : null}
            matrixDetailLabel={piece ? "星级 / 配装" : "查看资料"}
          />
  </>;
}
