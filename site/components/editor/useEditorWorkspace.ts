import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { itemMap, season, unitLabel, unitMap } from "@/data";
import { comboRequirements } from "@/domain/smeech-solver";
import { conflictingForm, equippedTraitIds, relatedUnitIds, traitCounts, usedPopulation } from "@/domain/team";
import type { Team } from "@/domain/types";
import type { BrowserFilters } from "../UnitBrowser";

export function useEditorWorkspace(params: Pick<URLSearchParams, "get">, team: Team) {
  const [quickOpen, setQuickOpen] = useState(params.get("import") === "roster");
  const [pivotsOpen, setPivotsOpen] = useState(false);
  const pivotTrigger = useRef<HTMLButtonElement>(null);
  const [previousImport, setPreviousImport] = useState<Team>();
  const quickTrigger = useRef<HTMLButtonElement>(null);
  const [wantedForm, setWantedForm] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pieceSelection, setPieceSelection] = useState<{ id: string; highlightRelated?: boolean } | null>(null);
  const pieceId = pieceSelection?.id ?? null;
  const highlightRelated = pieceSelection?.highlightRelated === true;
  const [rightPane, setRightPane] = useState<"equipment" | "details">("equipment");
  const [notesOpen, setNotesOpen] = useState(false);
  const [conditionsOpen, setConditionsOpen] = useState(false);
  const [duelOpen, setDuelOpen] = useState(false);
  const [mobileTool, setMobileTool] = useState<"units" | "gear" | "traits">("units");
  const workspaceSide = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!quickOpen && mobileTool === "gear" && window.matchMedia("(max-width: 760px)").matches) {
      workspaceSide.current?.scrollIntoView({ block: "nearest" });
    }
  }, [mobileTool, quickOpen, rightPane]);
  const [mobileReplace, setMobileReplace] = useState(false);
  const [commandsOpen, setCommandsOpen] = useState(false);
  const [boardToolsOpen, setBoardToolsOpen] = useState(false);
  const boardToolsRoot = useRef<HTMLDivElement>(null);
  const boardToolsButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!boardToolsOpen) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !boardToolsRoot.current?.contains(event.target)) setBoardToolsOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setBoardToolsOpen(false);
      boardToolsButton.current?.focus();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [boardToolsOpen]);
  function restoreBoardToolFocus(trigger: HTMLButtonElement | null) {
    const visible = trigger?.getClientRects().length ? trigger : boardToolsButton.current;
    visible?.focus({ preventScroll: true });
  }
  const commandRoot = useRef<HTMLDivElement>(null);
  const commandButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!commandsOpen) return;
    function dismiss(event: PointerEvent) {
      if (event.target instanceof Node && !commandRoot.current?.contains(event.target)) setCommandsOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setCommandsOpen(false);
      commandButton.current?.focus();
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [commandsOpen]);
  const [replacement, setReplacement] = useState<string | null>(null);
  const [listBoardCollapsed, setListBoardCollapsed] = useState(false);
  const [gridBoardCollapsed, setGridBoardCollapsed] = useState(true);
  const [browserFilters, setBrowserFilters] = useState<BrowserFilters>({ query: "", cost: 0, traitIds: [], unlock: false, view: "cards" });
  const toggleTrait = useCallback((id: string) => {
    setBrowserFilters(current => ({
      ...current,
      traitIds: current.traitIds.includes(id)
        ? current.traitIds.filter(traitId => traitId !== id)
        : [...current.traitIds, id],
    }));
    setMobileTool("units");
  }, []);
  const pieceRef = useRef(pieceId);
  pieceRef.current = pieceId;
  const selectedRef = useRef(selectedId);
  selectedRef.current = selectedId;

  const selected = selectedId ? unitMap.get(selectedId) : undefined;
  const piece = team.pieces.find((entry) => entry.instanceId === pieceId);
  const pieceUnit = piece && unitMap.get(piece.unitId);
  const matrixMode = browserFilters.view === "grid";
  const traitFocus = useMemo(() => {
    if (!highlightRelated || !piece || !pieceUnit || mobileReplace || matrixMode) return;
    const emblemTraits = equippedTraitIds(piece, itemMap);
    const traitIds = new Set([...pieceUnit.traits, ...emblemTraits]);
    const trayUnitIds = relatedUnitIds(piece.unitId, season.units, emblemTraits);
    const pieceIds = new Set(team.pieces.filter(entry =>
      trayUnitIds.has(entry.unitId) || equippedTraitIds(entry, itemMap).some(id => traitIds.has(id)),
    ).map(entry => entry.instanceId));
    return { traitIds, trayUnitIds, pieceIds };
  }, [highlightRelated, mobileReplace, matrixMode, piece, pieceUnit, team.pieces]);
  const collapsed = matrixMode ? gridBoardCollapsed : listBoardCollapsed;
  const setCollapsed = matrixMode ? setGridBoardCollapsed : setListBoardCollapsed;
  const teamStars = useMemo(() => {
    const stars = new Map<string, number>();
    for (const entry of team.pieces) stars.set(entry.unitId, Math.max(stars.get(entry.unitId) ?? 0, entry.stars));
    return stars;
  }, [team.pieces]);
  const inTeam = useMemo(
    () => new Set(team.pieces.map((entry) => entry.unitId)),
    [team.pieces],
  );
  const counts = useMemo(
    () => traitCounts(team.pieces, season.units, season.traits, season.items, comboRequirements(team.comboPlan)?.members),
    [team.pieces, team.comboPlan],
  );

  const targeting: "move" | "place" | null = pieceId ? "move" : selectedId ? "place" : null;
  const population = usedPopulation(team.pieces);
  const replacementUnit = replacement ? unitMap.get(replacement) : undefined;
  const replacementBlocked = !piece || piece.unitId === replacement || (!!replacement && !!conflictingForm(team.pieces, replacement));
  const replaceHint = mobileReplace
    ? (pieceUnit ? `选一张棋子替换${unitLabel(pieceUnit).base}` : "点要换下的棋子")
    : "";
  function toggleReplace() {
    setCommandsOpen(false);
    setReplacement(null);
    if (mobileReplace) { setMobileReplace(false); return; }
    setMobileReplace(true);
    setListBoardCollapsed(false);
    setPivotsOpen(false);
    setQuickOpen(false);
    setMobileTool("units");
    setBrowserFilters(current => ({ ...current, view: "cards" }));
  }

  return {
    quickOpen, setQuickOpen, pivotsOpen, setPivotsOpen, pivotTrigger, previousImport, setPreviousImport, quickTrigger,
    wantedForm, setWantedForm, selectedId, setSelectedId, pieceId, highlightRelated, setPieceSelection, pieceRef, selectedRef,
    rightPane, setRightPane, notesOpen, setNotesOpen, conditionsOpen, setConditionsOpen, duelOpen, setDuelOpen,
    mobileTool, setMobileTool, workspaceSide, mobileReplace, setMobileReplace, commandsOpen, setCommandsOpen,
    commandRoot, commandButton, boardToolsOpen, setBoardToolsOpen, boardToolsRoot, boardToolsButton, restoreBoardToolFocus,
    replacement, setReplacement, browserFilters, setBrowserFilters, toggleTrait, collapsed, setCollapsed,
    selected, piece, pieceUnit, matrixMode, traitFocus, teamStars, inTeam, counts, targeting, population,
    replacementUnit, replacementBlocked, replaceHint, toggleReplace,
  };
}

export type EditorWorkspace = ReturnType<typeof useEditorWorkspace>;
