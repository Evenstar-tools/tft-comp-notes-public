import { useEffect, useRef } from "react";
import { typing } from "./editor-shared";
import type { EditorState } from "./useEditorState";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorPersistence } from "./useEditorPersistence";
import type { EditorBoard } from "./useEditorBoard";

export function useEditorShortcuts(
  { undo, redo }: Pick<EditorState, "undo" | "redo">,
  { changePiece, removePiece }: Pick<EditorBoard, "changePiece" | "removePiece">,
  { busyRef, saveNow, initializing, pendingOpen }: Pick<EditorPersistence, "busyRef" | "saveNow" | "initializing" | "pendingOpen">,
  {
    commandRoot, boardToolsRoot, setPieceSelection, setSelectedId, setReplacement, setMobileReplace, pieceRef,
  }: Pick<EditorWorkspace,
    "commandRoot" | "boardToolsRoot" | "setPieceSelection" | "setSelectedId" | "setReplacement" | "setMobileReplace" | "pieceRef">,
) {
  // 快捷键；焦点在输入框里时不生效（Ctrl+S 除外）。
  const saveRef = useRef(saveNow);
  saveRef.current = saveNow;
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.target instanceof Element && event.target.closest("dialog[open]")) return;
      const mod = event.ctrlKey || event.metaKey;
      const locked = busyRef.current || initializing || pendingOpen;
      if (mod && event.key.toLowerCase() === "s") {
        event.preventDefault();
        if (!locked) saveRef.current();
        return;
      }
      if (locked || typing(event.target)) return;
      if (mod && event.key.toLowerCase() === "z") {
        event.preventDefault();
        return event.shiftKey ? redo() : undo();
      }
      if (mod && event.key.toLowerCase() === "y") {
        event.preventDefault();
        return redo();
      }
      if (mod || event.altKey) return;
      if (event.key === "Escape") {
        if (event.target instanceof Node && (commandRoot.current?.contains(event.target) || boardToolsRoot.current?.contains(event.target))) return;
        setPieceSelection(null);
        setSelectedId(null);
        setReplacement(null);
        setMobileReplace(false);
        return;
      }
      const id = pieceRef.current;
      if (!id) return;
      if (event.key === "Delete" || event.key === "Backspace") {
        event.preventDefault();
        removePiece(id);
      } else if (["1", "2", "3"].includes(event.key)) {
        changePiece({ stars: Number(event.key) as 1 | 2 | 3 });
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [changePiece, redo, removePiece, undo, initializing, pendingOpen]);
}
