import { useCallback, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { emptyTeam } from "@/domain/team";
import { readTeamStage, writeTeamStage } from "@/domain/team-stages";
import type { BoardStage, Team } from "@/domain/types";
import { readGuideBoardSource, type GuideBoardSource } from "../guide-board-transfer";

export function useEditorState(
  ownerMode: boolean,
  setGuideBoardSource: Dispatch<SetStateAction<GuideBoardSource | null>>,
  initialTeam?: Team,
) {
  const [draftTeam, setDraftTeam] = useState<Team>(() => initialTeam ?? emptyTeam());
  const [stage, setStage] = useState<BoardStage>("late");
  const team = useMemo(() => readTeamStage(draftTeam, stage), [draftTeam, stage]);
  const lateBoard = readTeamStage(draftTeam, "late");
  const [history, setHistory] = useState<Team[]>([]);
  const [future, setFuture] = useState<Team[]>([]);
  // 稳定回调读最新阵容用的引用（回调给 memo 组件，不随每次渲染变化）。
  const draftRef = useRef(draftTeam);
  const stageRef = useRef(stage);
  const teamRef = useRef(team);
  const showDraft = useCallback((next: Team, selectedStage: BoardStage = next.mainStage ?? "late", source?: GuideBoardSource | null) => {
    draftRef.current = next;
    stageRef.current = selectedStage;
    teamRef.current = readTeamStage(next, selectedStage);
    setDraftTeam(next);
    setStage(selectedStage);
    setGuideBoardSource(current => {
      if (source !== undefined || initialTeam) return source ?? null;
      if (current?.draftId === next.id) return current;
      return readGuideBoardSource(next.id) ?? (!ownerMode && next.sourceGuide ? {
        draftId: next.id, title: next.sourceGuide.title, href: next.sourceGuide.href, sourceGuide: next.sourceGuide,
      } : null);
    });
  }, [ownerMode, initialTeam]);

  const commit = useCallback((change: (prev: Team) => Team) => {
    const prev = teamRef.current;
    const next = change(prev);
    if (next === prev) return;
    const draft = draftRef.current;
    setHistory((values) => [...values.slice(-39), draft]);
    setFuture([]);
    showDraft(writeTeamStage(draft, stageRef.current, next), stageRef.current);
  }, [showDraft]);

  const historyRef = useRef(history);
  historyRef.current = history;
  const futureRef = useRef(future);
  futureRef.current = future;
  // 撤销 / 重做不回退云端版本号，避免保存时被当成旧版本冲突。
  const undo = useCallback(() => {
    const prev = historyRef.current.at(-1);
    if (!prev) return;
    const current = draftRef.current;
    setHistory(historyRef.current.slice(0, -1));
    setFuture([current, ...futureRef.current]);
    showDraft({ ...prev, revision: current.revision }, stageRef.current);
  }, [showDraft]);
  const redo = useCallback(() => {
    const next = futureRef.current[0];
    if (!next) return;
    const current = draftRef.current;
    setFuture(futureRef.current.slice(1));
    setHistory([...historyRef.current, current]);
    showDraft({ ...next, revision: current.revision }, stageRef.current);
  }, [showDraft]);

  return {
    draftTeam, stage, team, lateBoard, history, future, setHistory, setFuture,
    draftRef, stageRef, teamRef, showDraft, commit, undo, redo,
  };
}

export type EditorState = ReturnType<typeof useEditorState>;
