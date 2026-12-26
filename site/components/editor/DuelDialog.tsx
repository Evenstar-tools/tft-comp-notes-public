"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowRight, FlipHorizontal2, RotateCcw } from "lucide-react";
import { season, unitMap } from "@/data";
import { duelKey, duelMirror, duelMove, duelOpenings, duelRange, type DuelPiece, type DuelSide } from "@/domain/duel";
import { comparisonChoices, type CompareBoard } from "@/domain/guide-compare";
import { usedPopulation } from "@/domain/team";
import type { Piece, Team } from "@/domain/types";
import { sameEdition } from "@/domain/version-updates";
import { MatrixDialog } from "../MatrixDetails";
import { GameIconImage } from "../GameIconImage";
import { DuelField } from "./DuelField";
import "./duel.css";

type Board = Pick<CompareBoard, "id" | "title" | "name" | "pieces">;
type Props = { team: Team; selectedId: string | null; onClose: () => void };
const sides = ["enemy", "ally"] as const;
const sideName = { enemy: "敌方", ally: "我方" };
const name = (piece: Piece) => unitMap.get(piece.unitId)?.name.split(" · ")[0] ?? piece.unitId;
const preferred = (board: Board) => [...board.pieces].sort((a, b) =>
  Number(board.title.includes(name(b))) - Number(board.title.includes(name(a))) ||
  b.items.length - a.items.length || b.position - a.position)[0];
const rowLabel = (board: Board) => [board.title, board.name].filter(Boolean).join(" · ");
const levelLabel = (board: CompareBoard) => /^[一二三四五六七八九十0-9]+(级|人口)/.test(board.name) ?
  board.name : board.level + " 级 · " + board.name;

function Portrait({ piece }: { piece: Piece }) {
  return <GameIconImage className="duel-icon" src={unitMap.get(piece.unitId)?.image} alt="" width={40} height={40} />;
}

function Matchup({ boards, team, selectedId }: Omit<Props, "onClose"> & { boards: CompareBoard[] }) {
  const draft: Board = { id: "draft", title: team.name || "当前棋盘", name: "", pieces: team.pieces };
  const [base, setBase] = useState(() => {
    const ally = draft.pieces.length ? draft : boards[0];
    const other = boards.filter(b => !ally.title.startsWith(b.title));
    const enemy = other.find(b => b.level === usedPopulation(ally.pieces)) ?? other[0] ?? boards[0];
    return { ally, enemy };
  });
  const [positions, setPositions] = useState({ ally: base.ally.pieces, enemy: base.enemy.pieces });
  const [side, setSide] = useState<DuelSide>("enemy");
  const [query, setQuery] = useState("");
  const [only, setOnly] = useState(false);
  const [ranges, setRanges] = useState(new Map<string, number>());
  const [selected, setSelected] = useState(() => "ally:" + (selectedId ?? preferred(base.ally).instanceId));
  const [moving, setMoving] = useState(false);
  const options = useMemo(() => comparisonChoices(boards, unitMap, query).map(entry => entry.board), [boards, query]);
  const guide = boards.find(row => row.id === base[side].id)?.guide;
  const variants = boards.filter(b => b.guide === guide);
  const results = useMemo(() => duelOpenings(positions, ranges), [positions, ranges]);
  const focus = results.find(row => duelKey(row.source) === selected) ?? results[0];
  const unit = focus.source;
  const focused = duelKey(unit);
  const pressure = results.filter(r => r.source.side === "ally").map(({ source }) => {
    const incoming = results.filter(r => r.targets.includes(source));
    const single = incoming.filter(r => r.targets.length === 1).length;
    return { source, single, tied: incoming.length - single, total: incoming.length };
  }).filter(row => row.total).sort((a,b) => b.total - a.total || b.single - a.single);
  const blocked = focus.reason === "blocked" ? "当前被挡住，需等空位" : focus.reason === "random" ? "鱼骨头随机选敌"
    : focus.reason === "unknown" ? "射程待核实" : "暂无目标";

  function choose(board: Board) {
    setBase({ ...base, [side]: board });
    setPositions({ ...positions, [side]: board.pieces });
    setRanges(new Map([...ranges].filter(([key]) => !key.startsWith(side + ":"))));
    if (unit.side === side) setSelected(side + ":" + preferred(board).instanceId);
    setMoving(false);
  }
  function select(piece: DuelPiece, pickUp = false) {
    setSelected(duelKey(piece));
    setMoving(pickUp && (!moving || focused !== duelKey(piece)));
  }
  function move(piece: DuelPiece, to: number) {
    setPositions({ ...positions, [piece.side]: duelMove(positions[piece.side], piece.position, to) });
    select(piece);
  }
  function reset() {
    setPositions({ ally: base.ally.pieces, enemy: base.enemy.pieces });
    setRanges(new Map());
    setMoving(false);
  }

  return <div className="duel-layout">
    <section className="duel-picker">
      <div className="duel-controls">{sides.map(s =>
        <button key={s} type="button" className="btn secondary sm" aria-pressed={side === s}
          onClick={() => { setSide(s); setQuery(""); }}>选{sideName[s]}</button>)}
      </div>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)}
        placeholder="搜阵容或棋子" aria-label="搜阵容或棋子" />
      <select className="duel-options" aria-label="选择阵容" value={options.find(b => variants.includes(b))?.id ?? ""}
        onChange={event => { const board = options.find(b => b.id === event.target.value); if (board) choose(board); }}>
        <option disabled value="">{options.length ? "选择阵容" : "没有匹配阵容"}</option>
        {options.map(board => <option key={board.id} value={board.id}>{board.title}</option>)}
      </select>
      <div className="duel-list">
        {options.map(option => {
          const active = guide === option.guide;
          const board = active ? variants.find(b => b.id === base[side].id)! : option;
          return <button type="button" key={board.id} aria-pressed={active} onClick={() => choose(board)}>
            <Portrait piece={preferred(board)} /><span><strong>{board.title}</strong><small>{levelLabel(board)}</small></span>
          </button>;
        })}
        {!options.length && <p>没有匹配阵容</p>}
      </div>
      {variants.length > 0 && <select className="duel-variant" aria-label={sideName[side] + "棋盘"} value={base[side].id}
        onChange={event => choose(variants.find(b => b.id === event.target.value)!)}>
        {variants.map(b => <option key={b.id} value={b.id}>{levelLabel(b)}</option>)}
      </select>}
      {side === "ally" && draft.pieces.length > 0 && base.ally.id !== draft.id &&
        <button type="button" className="btn secondary sm" onClick={() => choose(draft)}>用编辑器当前盘</button>}
      <div className="duel-own">
        <strong>我方 · {base.ally.title}</strong>
        <div>{positions.ally.map(piece =>
          <button type="button" key={piece.instanceId} title={name(piece)}
            aria-label={"查看" + name(piece)} onClick={() => { setSelected("ally:" + piece.instanceId); setMoving(false); }}>
            <Portrait piece={piece} />
          </button>)}</div>
      </div>
    </section>
    <section className="duel-stage">
      {sides.map(s => <div className={"duel-side duel-" + s} key={s}>
        <b title={rowLabel(base[s])}>{sideName[s]} · {base[s].title}</b>
        <small>{usedPopulation(positions[s])} 人口</small>
        <button type="button" aria-label={"左右镜像" + sideName[s]} onClick={() => {
          setPositions({ ...positions, [s]: duelMirror(positions[s]) }); setMoving(false);
        }}><FlipHorizontal2 size={15} aria-hidden />镜像</button>
      </div>)}
      <DuelField results={results} focus={unit} moving={moving} only={only} select={select} move={move} />
      <div className="duel-hint">{moving ? "已选" + name(unit) + "，点同侧空格移动或点同侧棋子换位" : "点棋子看目标，再点同侧格子换位"}</div>
    </section>
    <section className="duel-inspector">
      <h3>开局普攻候选</h3>
      <div className="duel-target" aria-live="polite">
        <div><Portrait piece={unit} /><strong>{name(unit)}</strong></div>
        <ArrowRight size={19} aria-hidden />
        {!focus.targets.length ? <small>{blocked}</small> : <div className="duel-targets">
          {focus.targets.map(t => <button type="button" key={t.cell} onClick={() => select(t)}>
            <Portrait piece={t} /><strong>{name(t)}</strong>
          </button>)}
        </div>}
      </div>
      <div className="duel-facts">
        <label>射程<select aria-label="试算普攻射程" value={ranges.get(focused) ?? ""} onChange={event => {
          const next = new Map(ranges);
          if (event.target.value) next.set(focused, Number(event.target.value));
          else next.delete(focused);
          setRanges(next);
        }}>
          <option value="">{duelRange(unit) ? duelRange(unit) + " 格" : "未知"}</option>
          {[1,2,3,4,5,6,7,8,9,10].filter(n => n !== duelRange(unit)).map(n => <option key={n} value={n}>试 {n} 格</option>)}
        </select></label>
        {focus.steps !== undefined && <span>相距 {focus.distance} 格 · {focus.steps ? "需走 " + focus.steps + " 步" : "已在射程"}</span>}
        {focus.targets.length > 1 ? <b>并列候选</b> : focus.reason === "role" && <b>同格距 · 职责优先</b>}
      </div>
      <div className="duel-threats">
        <h3>我方承压</h3>
        {pressure.length === 0 && <small>暂无</small>}
        {pressure.map(({ source, single, tied }) => <button type="button" key={source.cell} onClick={() => select(source)}>
          <Portrait piece={source} />{name(source)}<small>{[single && single + " 人", tied && tied + " 人并列"].filter(Boolean).join(" + ")}</small>
        </button>)}
      </div>
      <div className="duel-legend"><span>我方候选</span><span>敌方候选</span></div>
      <div className="duel-actions">
        <button type="button" className="btn secondary sm" aria-pressed={only} onClick={() => setOnly(!only)}>只看选中棋子</button>
        <button type="button" className="btn secondary sm" onClick={reset}><RotateCcw size={14} aria-hidden />重置站位</button>
      </div>
      <details><summary>估算范围</summary>
        <p>按开局占位找进入射程的最短步数，再比六边格距离和中心距。同距考虑职责与相邻坦克，平手保留多名候选。</p>
        <p>双方独立估算。未模拟抢格、召唤物、技能、转火和强化变身。只计疾射火炮和鱼骨头的初始射程变化，可手动试算。</p>
      </details>
    </section>
  </div>;
}

export default function DuelDialog({ onClose, ...props }: Props) {
  const [boards, setBoards] = useState<CompareBoard[] | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { controller.abort(); setBoards(null); }, 10000);
    fetch("/api/guides/compare", { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!Array.isArray(data.boards) || !sameEdition(data.edition, season.id)) throw new Error();
      if (!controller.signal.aborted) setBoards(data.boards.filter((b: CompareBoard) => b.pieces.length));
    }).catch(() => { if (!controller.signal.aborted) setBoards(null); }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt]);
  return <MatrixDialog title="双棋盘对位" className="duel-dialog" closeLabel="结束对位" onClose={onClose}
    action={<span className="duel-preview">静态估算 · 试摆不写回</span>}>
    {boards === undefined ? <p role="status">正在读取公开棋盘…</p> : !boards?.length ?
      <p role="alert">{boards ? "暂无公开棋盘" : "暂时读不到棋盘"}
        <button type="button" className="btn secondary sm" onClick={() => { setBoards(undefined); setAttempt(n => n + 1); }}>重试</button></p>
      : <Matchup boards={boards} {...props} />}
  </MatrixDialog>;
}
