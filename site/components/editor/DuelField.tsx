import { useId, useRef } from "react";
import { unitLabel, unitMap } from "@/data";
import { BOARD_WIDTH, HEX_HEIGHT, HEX_WIDTH, ROW_PITCH, hexPosition } from "@/domain/board-layout";
import type { DuelPiece, DuelResult } from "@/domain/duel";
import { GameIconImage } from "../GameIconImage";

const height = ROW_PITCH * 7 + HEX_HEIGHT;
const cells = Array.from({ length: 56 }, (_, i) => i);
const colors = { ally: "#81f4d2", enemy: "#ff9b7c" };
const xPercent = (x: number) => x * 100 / BOARD_WIDTH + "%";
const yPercent = (y: number) => y * 100 / height + "%";

function Aim({ from, to, marker, active }: { from: DuelPiece; to: DuelPiece; marker: string; active: boolean }) {
  const a = hexPosition(from.cell), b = hexPosition(to.cell);
  const dx = b.x - a.x, dy = b.y - a.y;
  const trim = 39 / Math.hypot(dx, dy);
  return <line x1={a.x + HEX_WIDTH / 2 + dx * trim} y1={a.y + HEX_HEIGHT / 2 + dy * trim}
    x2={b.x + HEX_WIDTH / 2 - dx * trim} y2={b.y + HEX_HEIGHT / 2 - dy * trim}
    stroke={colors[from.side]} strokeWidth={active ? 3.6 : 2.1} strokeDasharray={active ? "8 5" : "6 6"}
    opacity={active ? 1 : .66} markerEnd={"url(#" + marker + ")"} />;
}

export function DuelField({ results, focus, only, moving, move, select }: {
  results: DuelResult[]; focus: DuelPiece; moving: boolean; only: boolean;
  select: (piece: DuelPiece, pickUp?: boolean) => void; move: (piece: DuelPiece, to: number) => void;
}) {
  const id = useId();
  const drag = useRef<DuelPiece | null>(null);
  const pieces = new Map(results.map(r => [r.source.cell, r.source]));
  const targets = results.find(r => r.source === focus)!.targets;
  const lines = results.filter(r => r.source === focus || (!only && r.source.side !== focus.side))
    .sort((a, b) => Number(a.source === focus) - Number(b.source === focus));
  return <div className="duel-field" style={{ aspectRatio: BOARD_WIDTH + "/" + height }}>
    {cells.map(cell => {
      const { x, y } = hexPosition(cell);
      const side = cell < 28 ? "enemy" : "ally";
      const local = cell < 28 ? 27 - cell : cell - 28;
      const piece = pieces.get(cell);
      const unit = piece && unitMap.get(piece.unitId);
      const label = (side === "ally" ? "我方" : "敌方") + (unit?.name ?? (piece ? piece.unitId : "空格")) +
        " · 第" + (1 + Math.floor(local / 7)) + "排第" + (1 + local % 7) + "格";
      return <button key={cell} type="button" className="duel-cell" data-side={side}
        data-selected={piece === focus || undefined} data-target={piece && targets.includes(piece) || undefined}
        data-movable={moving && side === focus.side && piece !== focus || undefined}
        style={{ left: xPercent(x), top: yPercent(y), width: xPercent(HEX_WIDTH), height: yPercent(HEX_HEIGHT) }}
        title={label} aria-label={label} tabIndex={piece || (moving && side === focus.side) ? 0 : -1}
        aria-pressed={piece ? piece === focus : undefined} draggable={!!piece}
        onDragStart={event => {
          if (!piece) return;
          drag.current = piece;
          event.dataTransfer.setData("text/plain", label);
          event.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={event => { if (drag.current?.side === side) event.preventDefault(); }}
        onDragEnd={() => { drag.current = null; }}
        onDrop={event => {
          event.preventDefault();
          if (drag.current?.side === side) move(drag.current, local);
          drag.current = null;
        }}
        onClick={() => {
          if (moving && focus.side === side && piece !== focus) move(focus, local);
          else if (piece) select(piece, true);
        }}>
        {unit && <span className="duel-piece" style={{ background: "var(--cost-" + unit.cost + ")" }}>
          <GameIconImage src={unit.image} alt="" draggable={false} />
          <span>{unitLabel(unit).base}</span>
        </span>}
      </button>;
    })}
    <svg viewBox={"0 0 " + BOARD_WIDTH + " " + height} aria-hidden="true">
      <defs>{(["ally", "enemy"] as const).map(side =>
        <marker key={side} id={id + side} markerWidth="10" markerHeight="10" refX="8" refY="5"
          markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10Z" fill={colors[side]} /></marker>)}</defs>
      {lines.map(({ source, targets }) => targets.map(t =>
        <Aim key={source.cell + "-" + t.cell} from={source} to={t} marker={id + source.side} active={source === focus} />))}
    </svg>
  </div>;
}
