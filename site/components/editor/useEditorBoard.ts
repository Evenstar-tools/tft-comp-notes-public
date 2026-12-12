import { useCallback, useEffect } from "react";
import { trackToolAction } from "@/lib/analytics";
import { missingEmblems, comboRequirements } from "@/domain/smeech-solver";
import { equipItem, transferEquipment } from "@/domain/equipment";
import { copyStageInto } from "@/domain/editor-arrangement";
import { moveBoardInstrument } from "@/domain/board-instruments";
import { itemMap, season, unitMap } from "@/data";
import { akaliForms, conflictingForm, movePiece, splitAlternate, stackPiece, switchAlternate, switchForm } from "@/domain/team";
import { createId } from "@/domain/id";
import { stageLabels } from "@/domain/team-stages";
import type { BoardInstrumentId, BoardStage, Piece, PieceLoadout } from "@/domain/types";
import type { GuideBoardSource } from "../guide-board-transfer";
import { resetPlayerGuideBoard } from "../player-team-storage";
import { equipmentRecipes } from "./editor-shared";
import type { EditorState } from "./useEditorState";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorPersistence } from "./useEditorPersistence";

export function useEditorBoard(
  state: Pick<EditorState, "team" | "stage" | "commit" | "draftRef" | "teamRef" | "stageRef" | "showDraft" | "setHistory" | "setFuture">,
  workspace: Pick<EditorWorkspace,
    "pieceId" | "highlightRelated" | "pieceRef" | "selectedRef" | "matrixMode" | "mobileReplace" | "replacement" |
    "setSelectedId" | "setPieceSelection" | "setWantedForm" | "setMobileReplace" | "setReplacement" |
    "setRightPane" | "setMobileTool">,
  guideBoardSource: GuideBoardSource | null,
  { busyRef, notify }: Pick<EditorPersistence, "busyRef" | "notify">,
) {
  const { team, stage, commit, draftRef, teamRef, stageRef, showDraft, setHistory, setFuture } = state;
  const {
    pieceId, highlightRelated, pieceRef, selectedRef, matrixMode, mobileReplace, replacement,
    setSelectedId, setPieceSelection, setWantedForm, setMobileReplace, setReplacement, setRightPane, setMobileTool,
  } = workspace;
  function selectStage(next: BoardStage) {
    if (stageRef.current === next) return;
    showDraft(draftRef.current, next);
    setHistory([]); setFuture([]);
    setSelectedId(null); setPieceSelection(null);
    setReplacement(null); setWantedForm(null); setMobileReplace(false);
    setMobileTool("units");
  }

  useEffect(() => {
    if (pieceId && !team.pieces.some((entry) => entry.instanceId === pieceId)) {
      setPieceSelection(null);
    }
  }, [team.pieces, pieceId]);

  const place = useCallback(
    (position: number, unitId: string) => {
      if (!unitMap.has(unitId) || teamRef.current.pieces.some(p => p.position === position)) return;
      if (conflictingForm(teamRef.current.pieces, unitId)) {
        setWantedForm(unitId);
        return;
      }
      const added: Piece = { instanceId: createId(), unitId, position, stars: 1, items: [] };
      commit(prev => ({ ...prev, pieces: [...prev.pieces, added] }));
      setSelectedId(unitId);
      setPieceSelection({ id: added.instanceId });
      setRightPane("equipment");
      setReplacement(null);
    },
    [commit],
  );
  const dropUnit = useCallback((position: number, unitId: string) => {
    const pieces = teamRef.current.pieces;
    if (!pieces.some(piece => piece.position === position)) return place(position, unitId);
    if (!unitMap.has(unitId)) return;
    const incoming: PieceLoadout = { instanceId: createId(), unitId, stars: 1, items: [] };
    const next = stackPiece(pieces, incoming, position);
    if (next !== pieces) commit(current => ({ ...current, pieces: next }));
  }, [commit, place]);
  const addUnit = useCallback(
    (unitId: string) => {
      const pieces = teamRef.current.pieces;
      if (conflictingForm(pieces, unitId)) { setWantedForm(unitId); return; }
      const position = Array.from({ length: 28 }, (_, index) => index).find(
        (index) => !pieces.some((entry) => entry.position === index),
      );
      if (position === undefined) { setReplacement(unitId); return; }
      place(position, unitId);
    },
    [place],
  );
  function resolveForm(id: string) {
    const instance = teamRef.current.pieces.find(p => akaliForms.some(form => form === p.unitId));
    commit(prev => ({ ...prev, pieces: switchForm(prev.pieces, id) }));
    setWantedForm(null); setSelectedId(id);
    setPieceSelection(instance ? { id: instance.instanceId } : null);
    notify({ kind: "ok", text: "已切换形态，保留原站位、星级和装备。" });
  }
  const selectUnit = useCallback((id: string) => {
    setPieceSelection(null);
    setSelectedId((current) => (current === id ? null : id));
  }, []);
  const pickFromTray = useCallback((unitId: string) => {
    if (mobileReplace) {
      const current = teamRef.current.pieces;
      const target = current.find(entry => entry.instanceId === pieceRef.current);
      if (!target) { notify({ kind: "info", text: "先点棋盘上要换下的棋子。" }); return; }
      if (target.unitId === unitId) return;
      const conflict = conflictingForm(current, unitId);
      if (!conflict) setReplacement(unitId);
      else if (conflict.instanceId === target.instanceId) {
        setWantedForm(unitId);
        setMobileReplace(false);
      } else {
        notify({ kind: "info", text: "场上已有另一形态的阿卡丽，先选中她再切换。" });
      }
      return;
    }
    const placed = teamRef.current.pieces.find(entry => entry.unitId === unitId);
    if (!placed) { addUnit(unitId); return; }
    setPieceSelection({ id: placed.instanceId });
    setSelectedId(unitId);
    setRightPane("equipment");
  }, [addUnit, mobileReplace, notify]);
  const showUnlock = useCallback((unitId: string) => {
    setMobileReplace(false);
    setReplacement(null);
    setPieceSelection(null);
    setSelectedId(unitId);
    setRightPane("details");
    setMobileTool("gear");
  }, []);
  const selectInstrument = useCallback(() => {
    setPieceSelection(null);
    setSelectedId(null);
  }, []);
  const replaceSelected = useCallback(() => {
    const id = pieceRef.current;
    const current = teamRef.current;
    const previous = current.pieces.find(entry => entry.instanceId === id);
    if (!replacement || !previous || previous.unitId === replacement || conflictingForm(current.pieces, replacement)) return;
    const pieces = current.pieces.map(entry => entry.instanceId === id ? { ...entry, unitId: replacement, stars: 1 as const, items: [] } : entry);
    commit(prev => ({ ...prev, pieces }));
    setSelectedId(replacement);
    setRightPane("equipment");
    setMobileTool("gear");
    setReplacement(null);
    setMobileReplace(false);
  }, [commit, replacement]);
  const removePiece = useCallback(
    (instanceId: string) => {
      const pieces = teamRef.current.pieces;
      const current = pieces.find(entry => entry.instanceId === instanceId);
      if (!current) return;
      const { alternate, position } = current;
      const remaining = pieces.filter(entry => entry !== current);
      if (alternate && conflictingForm(remaining, alternate.unitId)) {
        notify({ kind: "info", text: "替补与场上阿卡丽形态冲突，请先调整形态。" });
        return;
      }
      const next = alternate
        ? pieces.map(entry => entry === current ? { ...alternate, position } : entry)
        : remaining;
      commit(prev => ({ ...prev, pieces: next }));
      if (pieceRef.current === instanceId) {
        setPieceSelection(null);
        setSelectedId(null);
      }
    },
    [commit, notify],
  );
  const movePieceTo = useCallback(
    (instanceId: string, position: number) => commit(current => {
      const pieces = movePiece(current.pieces, instanceId, position);
      return pieces === current.pieces ? current : { ...current, pieces };
    }),
    [commit],
  );
  const moveEquipmentTo = useCallback((fromId: string, index: number, itemId: string, position: number) => {
    const item = itemMap.get(itemId);
    if (!item || busyRef.current) return;
    commit(current => {
      const target = current.pieces.find(piece => piece.position === position);
      if (!target) return current;
      const pieces = transferEquipment(current.pieces, fromId, index, item, target.instanceId, equipmentRecipes);
      return pieces === current.pieces ? current : { ...current, pieces };
    });
  }, [commit]);
  const switchBoardAlternate = useCallback((instanceId: string) => {
    const pieces = teamRef.current.pieces;
    const alternate = pieces.find(piece => piece.instanceId === instanceId)?.alternate;
    if (!alternate) return;
    const next = switchAlternate(pieces, instanceId);
    if (next === pieces) {
      notify({ kind: "info", text: "场上已有另一形态的阿卡丽，无法换上这个替补。" });
      return;
    }
    commit(current => ({ ...current, pieces: next }));
    setPieceSelection({ id: alternate.instanceId });
    setSelectedId(alternate.unitId);
    setRightPane("equipment");
    setReplacement(null);
    setMobileReplace(false);
  }, [commit, notify]);
  const splitBoardAlternate = useCallback((instanceId: string, position: number) => {
    const pieces = teamRef.current.pieces;
    const next = splitAlternate(pieces, instanceId, position);
    if (next !== pieces) commit(current => ({ ...current, pieces: next }));
    else notify({ kind: "info", text: "场上已有另一形态的阿卡丽，无法拆出这个替补。" });
  }, [commit, notify]);
  const moveInstrumentTo = useCallback((id: BoardInstrumentId, position: number) => {
    if (!busyRef.current) commit(current => moveBoardInstrument(current, season, id, position));
  }, [commit]);
  // 点格子：点棋子 = 选中 / 取消；已选棋子时点空格 = 移动；只选了英雄时点空格 = 放置。
  const onCell = useCallback(
    (position: number, target?: Piece) => {
      if (mobileReplace) {
        if (!target) return;
        setPieceSelection({ id: target.instanceId });
        setSelectedId(target.unitId);
        return;
      }
      if (target) {
        if (pieceRef.current === target.instanceId && !replacement && (matrixMode || highlightRelated)) {
          setPieceSelection(null);
          setSelectedId(null);
        } else {
          setPieceSelection({ id: target.instanceId, highlightRelated: !matrixMode });
          setSelectedId(target.unitId);
          setRightPane("equipment");
          setMobileTool(current => matrixMode || current === "gear" ? "gear" : "units");
        }
        return;
      }
      if (replacement) return;
      if (pieceRef.current) return movePieceTo(pieceRef.current, position);
      if (selectedRef.current) return place(position, selectedRef.current);
      notify({ kind: "info", text: matrixMode ? "从羁绊网选棋子加入阵容。" : "从棋子架拖到已占格可加入替补，盘上棋子互拖交换站位。" });
    },
    [highlightRelated, matrixMode, mobileReplace, movePieceTo, notify, place, replacement],
  );
  const changePiece = useCallback(
    (change: Partial<Piece>) => {
      const id = pieceRef.current;
      if (!id) return;
      commit((prev) => ({
        ...prev,
        pieces: prev.pieces.map((entry) =>
          entry.instanceId === id ? { ...entry, ...change } : entry,
        ),
      }));
    },
    [commit],
  );

  function assignEmblem(traitId: string, holderId: string) {
    if (busyRef.current) return;
    const before = teamRef.current;
    commit(current => {
      const plan = comboRequirements(current.comboPlan);
      if (!plan || !missingEmblems(current.pieces, plan.emblems).includes(traitId)) return current;
      const piece = current.pieces.find(p => p.instanceId === holderId);
      const item = itemMap.get("emblem-" + traitId);
      if (!piece || !item || unitMap.get(piece.unitId)?.traits.includes(traitId) || piece.items.includes(item.id)) return current;
      const choice = equipItem(piece.items, item, equipmentRecipes);
      if (!choice) return current;
      return { ...current, pieces: current.pieces.map(p => p === piece ? { ...p, items: choice.items } : p) };
    });
    const after = teamRef.current;
    const plan = comboRequirements(after.comboPlan);
    if (!plan || before === after) return;
    const remaining = missingEmblems(after.pieces, plan.emblems).length;
    notify({ kind: "ok", text: remaining ? "已佩戴，还需分配 " + remaining + " 枚纹章" : "纹章已全部分配" });
    if (!remaining) trackToolAction({ action: "combo_ready", surface: "editor" });
  }

  function reuseStage(from: BoardStage) {
    if (from === stageRef.current || busyRef.current) return;
    const target = stageLabels[stageRef.current];
    if (teamRef.current.pieces.length &&
        !window.confirm("用" + stageLabels[from] + "站位和装备替换" + target + "棋盘？本次替换可撤销。")) return;
    commit(current => copyStageInto(current, draftRef.current, from));
    setSelectedId(null);
    setPieceSelection(null);
    setWantedForm(null);
    setReplacement(null);
    setMobileReplace(false);
    notify({ kind: "ok", text: "已将" + stageLabels[from] + "复制到" + target + "，可独立调整或撤销。" });
  }
  function clearBoard() {
    commit((current) => current.pieces.length ? { ...current, pieces: [], instrumentPositions: undefined } : current);
    setSelectedId(null);
    setPieceSelection(null);
    setWantedForm(null);
    notify({ kind: "info", text: `${stageLabels[stage]}棋盘已清空，可撤销。` });
  }
  function resetGuideBoard() {
    const official = guideBoardSource?.officialBoard;
    if (!official) return;
    commit(current => resetPlayerGuideBoard(current, official));
    setSelectedId(null);
    setPieceSelection(null);
    setWantedForm(null);
  }

  const removeSelected = useCallback(() => {
    if (pieceRef.current) removePiece(pieceRef.current);
  }, [removePiece]);
  const confirmCraft = useCallback((name: string) =>
    notify({ kind: "ok", text: `已合成${name}` }), [notify]);


  return {
    selectStage, dropUnit, addUnit, resolveForm, selectUnit, pickFromTray, showUnlock, selectInstrument, replaceSelected,
    removePiece, movePieceTo, moveEquipmentTo, switchBoardAlternate, splitBoardAlternate, moveInstrumentTo, onCell,
    changePiece, assignEmblem, reuseStage, clearBoard, resetGuideBoard, removeSelected, confirmCraft,
  };
}

export type EditorBoard = ReturnType<typeof useEditorBoard>;
