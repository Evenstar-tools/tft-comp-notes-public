"use client";
import { useLayoutEffect, useRef, type RefObject } from "react";
import { flushSync } from "react-dom";
import { Crosshair } from "lucide-react";
import type { Team } from "@/domain/types";

// 先腾出牛头的路线，再换洛克和派克，最后让巴德从兔子身前绕过。
// 高度以一格为单位，负值向上。
const paths: Record<string, [delay: number, rise: number]> = {
  alistar: [0, .95], swain: [0, -.24], smeech: [120, .15],
  locke: [330, .7], pyke: [330, -.24],
  bard: [630, -.95], mel: [630, .08],
};

export function GuideCornerSwitch({ board, current, other, left, onChange }: {
  board: RefObject<HTMLDivElement | null>; current: Team; other: Team; left: boolean; onChange: (left: boolean) => void;
}) {
  const running = useRef<Animation[]>([]);
  useLayoutEffect(() => () => running.current.forEach(animation => animation.cancel()), []);

  function choose(next: boolean) {
    if (next === left) return;
    const root = board.current;
    if (!root || !root.animate || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      running.current.forEach(animation => animation.cancel());
      onChange(next);
      return;
    }
    // 棋格按位置复用。先记下途中位置，再以新棋格为终点，连续换边也能接着走。
    const cells = root.querySelectorAll<HTMLElement>(".board-hex");
    const before = new Map(current.pieces.map(piece => [piece.instanceId, cells[piece.position].getBoundingClientRect()]));
    running.current.forEach(animation => animation.cancel());
    running.current = [];
    flushSync(() => onChange(next));
    for (const piece of other.pieces) {
      const cell = cells[piece.position];
      const from = before.get(piece.instanceId);
      if (!from) continue;
      if (piece.unitId === "aurora") {
        running.current.push(cell.animate([
          { filter: "none" }, { filter: "drop-shadow(0 0 6px #ffdf8e)" }, { filter: "none" },
        ], { duration: 520, delay: 820 }));
        continue;
      }
      const to = cell.getBoundingClientRect();
      const dx = from.left - to.left, dy = from.top - to.top;
      if (Math.hypot(dx, dy) < 1) continue;
      // 对调的棋子沿不同弧线错开，替补头像跟随本体。
      const [delay, rise] = paths[piece.unitId] ?? [0, 0];
      const lift = rise * to.height;
      const badge = cell.nextElementSibling;
      const targets = badge?.classList.contains("board-alternate") ? [cell, badge] : [cell];
      for (const target of targets) {
        const zIndex = target === cell ? 3 : 4;
        running.current.push(target.animate([
          { transform: `translate(${dx}px, ${dy}px)`, zIndex },
          { transform: `translate(${dx / 2}px, ${dy / 2 + lift}px)`, zIndex },
          { transform: "translate(0, 0)", zIndex },
        ], { duration: 520, delay, fill: "backwards", easing: "cubic-bezier(.35,0,.2,1)" }));
      }
    }
  }

  return <div className="guide-corner-switch" role="group" aria-label="对手主 C 站位">
    <button type="button" aria-pressed={left} onClick={() => choose(true)}><Crosshair size={15} aria-hidden />左底角</button>
    <span>对手主 C</span>
    <button type="button" aria-pressed={!left} onClick={() => choose(false)}>右底角<Crosshair size={15} aria-hidden /></button>
  </div>;
}
