import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw, SkipBack, Undo2 } from "lucide-react";
import { hexPosition } from "@/domain/board-layout";
import type { DuelFrame, DuelPiece } from "@/domain/duel";
import type { DuelAdvice } from "@/domain/duel-advice";
import { unitMap } from "@/data";
import type { Piece } from "@/domain/types";

export const duelName = (piece: Piece) => unitMap.get(piece.unitId)?.name.split(" · ")[0] ?? piece.unitId;

const start = { step: 0, playing: false, animate: false };

export function useDuelPlayback(frames: DuelFrame[]) {
  const [cursor, setCursor] = useState(start);
  const { step, playing } = cursor;
  const last = frames.length - 1;
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(() => {
      setCursor(current => current.playing && current.step === step
        ? { step: step + 1, playing: step + 1 < last, animate: true } : current);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [last, playing, step]);

  const rewind = () => setCursor(start);
  const pause = () => { if (playing) setCursor({ ...cursor, playing: false }); };
  const jump = (delta: number) => setCursor({ step: step + delta, playing: false, animate: true });
  function play() {
    if (playing) pause();
    else if (step === last) setCursor({ ...start, playing: true });
    else setCursor({ step: step + 1, playing: step + 1 < last, animate: true });
  }
  const frame = frames[step];
  const inRange = frame.results.filter(row => row.steps === 0).length;
  const stop = frame.stop === "cycle" ? "重复走位" : frame.stop === "limit" ? "到达上限" : "停止走位";
  const progress = step ? step + (frame.stop ? "" : " / " + last) + " 步" : "开局" + (last ? " · 共 " + last + " 步" : "");
  const label = playing ? "暂停" : step === last && last > 0 ? "重播" : "播放";
  const controls = <div className="duel-playback" role="group" aria-label="开局走位推演">
    <div className="duel-clock" aria-live="polite">
      <strong>{progress}{frame.stop && " · " + stop}</strong>
      <span>射程内 {inRange}{frame.waiting.length > 0 && " · 等位 " + frame.waiting.length}</span>
    </div>
    <button type="button" onClick={rewind} disabled={!step && !playing} title="回到开局" aria-label="回到开局">
      <SkipBack size={17} aria-hidden />
    </button>
    <button type="button" onClick={() => jump(-1)} disabled={!step} title="上一步" aria-label="上一步">
      <ChevronLeft size={21} aria-hidden />
    </button>
    <button type="button" className="duel-play" onClick={play} disabled={!last}>
      {playing ? <Pause size={16} aria-hidden /> : step === last ? <RotateCcw size={16} aria-hidden /> : <Play size={16} aria-hidden />}
      {label}
    </button>
    <button type="button" onClick={() => jump(1)} disabled={step === last} title="下一步" aria-label="下一步">
      <ChevronRight size={21} aria-hidden />
    </button>
  </div>;
  return { ...cursor, controls, pause, rewind, frame };
}

function direction(piece: DuelPiece, to: number) {
  const start = hexPosition(piece.position), end = hexPosition(to);
  return (start.x > end.x ? "左" : "右") + (start.y === end.y ? "" : start.y > end.y ? "上" : "下") + "移一格";
}

export function DuelTip({ advice, blocked, undo, apply }: {
  advice?: DuelAdvice; blocked: DuelPiece[]; undo: boolean; apply: () => void;
}) {
  if (!advice) return blocked.length ? <div className="duel-tip">
    <strong>{blocked.map(duelName).join("、")}开局被卡</strong>
    <small>逐步推演，看看前排让位后能否进入射程。</small>
  </div> : null;
  const { piece, to, ready, relief, cost, delay } = advice;
  const describe = (c: NonNullable<DuelAdvice["cost"]>) => duelName(c.piece) + " " + c.before + "→" + c.after;
  return <div className="duel-tip" aria-live="polite">
    <div>
      <strong>{undo ? "已试摆" : ready ? duelName(ready.piece) + "开局被卡" : "分摊前排压力"}</strong>
      <span>{duelName(piece)}{direction(piece, to)}</span>
    </div>
    <button type="button" className={undo ? "btn secondary" : "btn primary"} onClick={apply}>
      {undo && <Undo2 size={15} aria-hidden />}{undo ? "撤销" : "试摆"}
    </button>
    <small>
      {ready && <span>{duelName(ready.piece)}进射程 · {ready.before != null && "第 " + ready.before + " 步 → "}
        {ready.step ? "第 " + ready.step + " 步" : "开局"}{ready.target && "可打" + duelName(ready.target)}</span>}
      {(relief || cost) && <span>开局单独锁定 · {relief && <span>{describe(relief)}{cost && "，"}</span>}
        {cost && <span>{describe(cost)}</span>}</span>}
      {delay && <span>最短步数 · {describe(delay)}</span>}
      {!cost && !delay && "走位后目标仍会变。"}
    </small>
  </div>;
}
