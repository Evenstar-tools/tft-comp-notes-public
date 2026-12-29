import { useId, useRef } from "react";
import { Footprints } from "lucide-react";
import { unitLabel, unitMap } from "@/data";
import { compactBoardNames } from "@/domain/board-label";
import { BOARD_WIDTH, HEX_HEIGHT, HEX_WIDTH, ROW_PITCH, hexPosition } from "@/domain/board-layout";
import { duelKey, type DuelFrame, type DuelPiece } from "@/domain/duel";
import type { SpellView } from "@/domain/duel-spells";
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
    opacity={active ? 1 : .66} markerEnd={marker ? "url(#" + marker + ")" : undefined} />;
}

function SpellMark({ spell }: { spell: SpellView }) {
  const point = (cell: number) => {
    const { x, y } = hexPosition(cell);
    return { x: x + HEX_WIDTH / 2, y: y + HEX_HEIGHT / 2 };
  };
  const from = point(spell.source.cell), fire = point(spell.landing), to = point(spell.target.cell);
  const dx = to.x - fire.x, dy = to.y - fire.y;
  const edgeX = dx ? ((dx > 0 ? BOARD_WIDTH : 0) - fire.x) / dx : Infinity;
  const edgeY = dy ? ((dy > 0 ? height : 0) - fire.y) / dy : Infinity;
  const length = Math.min(edgeX, edgeY);
  return <g>
    {spell.kind === "sweep" && <>
      <line x1={from.x} y1={from.y} x2={fire.x} y2={fire.y} stroke="#8ff8ea" strokeWidth="4" strokeDasharray="6 6" />
      <line x1={fire.x} y1={fire.y} x2={fire.x+dx*length} y2={fire.y+dy*length} stroke="#ffdf83" strokeWidth="20" opacity=".24" />
      <line x1={fire.x} y1={fire.y} x2={fire.x+dx*length} y2={fire.y+dy*length} stroke="#ffe898" strokeWidth="3" />
      {spell.grazes.map(hit => {
        const pos = point(hit.cell);
        return <polygon key={hit.cell} points="0,-50 43,-25 43,25 0,50 -43,25 -43,-25"
          transform={"translate(" + pos.x + " " + pos.y + ")"} stroke="#ffdc96" strokeWidth="4" strokeDasharray="7 6" fill="none" />;
      })}
      <circle cx={fire.x} cy={fire.y} r="12" fill="#162536" stroke="#9af8e9" strokeWidth="5" />
    </>}
    {spell.kind === "slam" && <Aim from={spell.source} to={spell.target} marker="" active />}
    {(spell.aimed || spell.kind === "slam") &&
      <path transform={"translate(" + to.x + " " + (to.y-34) + ")"} fill="#ffe69f" stroke="#36280b" strokeWidth="2" d="M-11 -8H11L0 6Z" />}
  </g>;
}

export function DuelField({ frame, step, animate, focus, only, editing, moving, move, select, spell, aim }: {
  spell?: SpellView; aim: (cell: number, target?: DuelPiece) => void;
  frame: DuelFrame; step: number; animate: boolean; focus: DuelPiece; editing: boolean; moving: boolean; only: boolean;
  select: (piece: DuelPiece, pickUp?: boolean) => void; move: (piece: DuelPiece, to: number) => void;
}) {
  const id = useId();
  const drag = useRef<DuelPiece | null>(null);
  const { results, moves } = frame;
  const pieces = new Map(results.map(r => [r.source.cell, r.source]));
  const targets = spell?.hits ?? results.find(r => r.source === focus)!.targets;
  const lines = spell ? [] : results.filter(r => r.source === focus || (!only && r.source.side !== focus.side))
    .sort((a, b) => Number(a.source === focus) - Number(b.source === focus));
  const size = { width: xPercent(HEX_WIDTH), height: yPercent(HEX_HEIGHT) };
  return <div className="duel-field" data-step={step} data-animate={animate || undefined}
    style={{ aspectRatio: BOARD_WIDTH + "/" + height }}>
    {cells.map(cell => {
      const { x, y } = hexPosition(cell);
      const piece = pieces.get(cell);
      const side = piece?.side ?? (cell < 28 ? "enemy" : "ally");
      const local = editing ? (cell < 28 ? 27 - cell : cell - 28) : cell;
      const unit = piece && unitMap.get(piece.unitId);
      const next = !spell && moves.get(focus.cell) === cell;
      const landing = spell?.kind === "sweep" && spell.choices.includes(cell);
      const castable = !!spell && !!piece && side !== focus.side;
      const marked = landing && spell?.landing === cell;
      const covered = !!piece && !!spell && spell.hits.includes(piece);
      const movable = moving && side === focus.side && piece !== focus;
      const label = (side === "ally" ? "我方" : "敌方") + (unit?.name ?? (piece ? piece.unitId : "空格")) +
        (editing ? " · " : " · 全盘") + "第" + (1 + Math.floor(local / 7)) + "排第" + (1 + local % 7) + "格" +
        (movable ? (piece ? " · 可换位" : " · 可移动到这里") : moving && piece === focus ? " · 取消换位" : "") +
        (next ? " · 选中棋子的下一格" : "") + (marked ? " · 当前落点" : landing ? " · 可选闪烁落点" : "") +
        (covered ? " · 在技能范围内" : piece && spell?.grazes.includes(piece) ? " · 扫线擦边" : "") + (castable ? " · 可指定目标" : "");
      return <button key={cell} type="button" className="duel-cell" data-side={side}
        data-occupied={!!piece || undefined} data-area={spell?.area.includes(cell) || undefined}
        data-landing={landing ? (marked ? "active" : "open") : undefined}
        data-aim={castable || undefined}
        data-selected={piece === focus || undefined} data-target={piece && targets.includes(piece) || undefined}
        data-movable={movable || undefined}
        style={{ left: xPercent(x), top: yPercent(y), ...size }}
        title={label} aria-label={label} tabIndex={spell ? (landing || castable ? 0 : -1) : (piece || (moving && side === focus.side) ? 0 : -1)}
        aria-pressed={spell ? (landing ? marked : castable ? piece === spell.target && spell.aimed : undefined) :
          piece ? piece === focus : undefined} draggable={editing && !!piece && !spell}
        onDragStart={event => {
          if (!piece || !editing || spell) return;
          drag.current = piece;
          event.dataTransfer.setData("text/plain", label);
          event.dataTransfer.effectAllowed = "move";
          const token = event.currentTarget.parentElement?.querySelector('[data-token="' + cell + '"]');
          if (token) event.dataTransfer.setDragImage(token, token.clientWidth / 2, token.clientHeight / 2);
        }}
        onDragOver={event => { if (drag.current?.side === side) event.preventDefault(); }}
        onDragEnd={() => { drag.current = null; }}
        onDrop={event => {
          event.preventDefault();
          if (!spell && editing && drag.current?.side === side) move(drag.current, local);
          drag.current = null;
        }}
        onClick={() => {
          if (spell) {
            if (landing || castable) aim(cell, piece);
            return;
          }
          if (moving && focus.side === side && piece !== focus) move(focus, local);
          else if (piece) select(piece, editing);
        }}>
        {next && <Footprints className="duel-next" aria-hidden />}
      </button>;
    })}
    {results.map(({ source }) => {
      const unit = unitMap.get(source.unitId);
      const { x, y } = hexPosition(source.cell);
      return <span className="duel-token" data-token={source.cell} key={duelKey(source)} aria-hidden
        style={{ ...size, transform: "translate(" + x * 100 / HEX_WIDTH + "%," + y * 100 / HEX_HEIGHT + "%)" }}>
        {unit ? <span className="duel-piece" style={{ background: "var(--cost-" + unit.cost + ")" }}>
          <GameIconImage src={unit.image} alt="" draggable={false} />
          <span>{compactBoardNames[unit.id] ?? unitLabel(unit).base}</span>
        </span> : "?"}
      </span>;
    })}
    <svg key={step} viewBox={"0 0 " + BOARD_WIDTH + " " + height} aria-hidden="true">
      <defs>{(["ally", "enemy"] as const).map(side =>
        <marker key={side} id={id + side} markerWidth="10" markerHeight="10" refX="8" refY="5"
          markerUnits="userSpaceOnUse" orient="auto"><path d="M0 0L10 5L0 10Z" fill={colors[side]} /></marker>)}</defs>
      {spell && <SpellMark spell={spell} />}
      {lines.map(({ source, targets }) => targets.map(t =>
        <Aim key={source.cell + "-" + t.cell} from={source} to={t} marker={id + source.side} active={source === focus} />))}
    </svg>
  </div>;
}
