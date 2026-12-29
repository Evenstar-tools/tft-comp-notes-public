"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight, FlipHorizontal2, RotateCcw, Undo2, X } from "lucide-react";
import { season, unitMap } from "@/data";
import { duelKey, duelMirror, duelMove, duelPressure, duelRange, duelTimeline, type DuelPiece, type DuelSide } from "@/domain/duel";
import { hasSpell, spellView, type SpellChoice } from "@/domain/duel-spells";
import { duelAdvice, type DuelAdvice } from "@/domain/duel-advice";
import { comparisonChoices, type CompareBoard } from "@/domain/guide-compare";
import { usedPopulation } from "@/domain/team";
import type { Piece, Team } from "@/domain/types";
import { sameEdition } from "@/domain/version-updates";
import { MatrixDialog } from "../MatrixDetails";
import { boardDetailName } from "@/domain/board-label";
import { GameIconImage } from "../GameIconImage";
import { DuelField } from "./DuelField";
import { DuelTip, duelName as name, useDuelPlayback } from "./DuelPlayback";
import "./duel.css";

type Board = Pick<CompareBoard, "id" | "title" | "name" | "pieces">;
type DuelEdit = {
  action: "试摆" | "镜像" | "换位" | "换阵" | "射程" | "重置";
  base: Record<DuelSide, Board>;
  positions: Record<DuelSide, Piece[]>;
  ranges: Map<string, number>;
  selected: string;
  side: DuelSide;
  trial?: DuelAdvice;
  spellChoice?: SpellChoice;
};
type Props = { team: Team; selectedId: string | null; onClose: () => void };
const sides = ["enemy", "ally"] as const;
const sideName = { enemy: "敌方", ally: "我方" };
const preferred = (board: Board) => [...board.pieces].sort((a, b) =>
  Number(board.title.includes(name(b))) - Number(board.title.includes(name(a))) ||
  b.items.length - a.items.length || b.position - a.position)[0];
const rowLabel = (board: Board, label = board) =>
  [label.title, boardDetailName(label.name, usedPopulation(board.pieces), label.title)].filter(Boolean).join(" · ");
const levelLabel = (board: CompareBoard) => !boardDetailName(board.name, board.level, board.title) ? board.level + " 级" :
  /^[一二三四五六七八九十0-9]+(级|人口)/.test(board.name) ? board.name : board.level + " 级 · " + board.name;

function Portrait({ piece }: { piece: Piece }) {
  return <GameIconImage className="duel-icon" src={unitMap.get(piece.unitId)?.image} alt="" width={40} height={40} />;
}

function Matchup({ boards, team, selectedId }: Omit<Props, "onClose"> & { boards: CompareBoard[] }) {
  const draft: Board = { id: "draft", title: team.name || "当前棋盘", name: "", pieces: team.pieces };
  const [base, setBase] = useState<DuelEdit["base"]>(() => {
    const ally = draft.pieces.length ? draft : boards[0];
    const other = boards.filter(b => !ally.title.startsWith(b.title));
    const enemy = other.find(b => b.level === usedPopulation(ally.pieces)) ?? other[0] ?? boards[0];
    return { ally, enemy };
  });
  const [positions, setPositions] = useState({ ally: base.ally.pieces, enemy: base.enemy.pieces });
  // A transferred board has a single editor title. Only split an exact public
  // title + variant match, leaving custom names, flex swaps and stages intact.
  const source = base.ally.id === draft.id ? boards.find(b => b.title + " · " + b.name === draft.title) : undefined;
  const labels = { ally: rowLabel(base.ally, source), enemy: rowLabel(base.enemy) };
  const [side, setSide] = useState<DuelSide>("enemy");
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const [only, setOnly] = useState(false);
  const [ranges, setRanges] = useState(new Map<string, number>());
  const [selected, setSelected] = useState(() => "ally:" + (selectedId ?? preferred(base.ally).instanceId));
  const [moving, setMoving] = useState(false);
  const [spellChoice, setSpellChoice] = useState<SpellChoice>();
  const [history, setHistory] = useState<DuelEdit[]>([]);
  const previous = history[history.length - 1];
  const trial = previous?.trial;
  const current = boards.find(row => row.id === base[side].id);
  const variants = boards.filter(b => b.guide === current?.guide);
  const canSwitchVariant = variants.length > 1;
  const options = useMemo(() => comparisonChoices(boards, unitMap, query, { selectedId: current?.id })
    .map(({ board }) => board), [boards, current, query]);
  const matchesCurrent = !!current && options.includes(current);
  const frames = useMemo(() => duelTimeline(positions, ranges), [positions, ranges]);
  const advice = useMemo(() => trial ?? duelAdvice(positions, ranges, frames), [positions, ranges, frames, trial]);
  const blockedAllies = frames[0].results.filter(r => r.source.side === "ally" && r.reason === "blocked").map(r => r.source);
  const { frame, step, playing, controls, rewind, pause, animate } = useDuelPlayback(frames);
  const { results } = frame;
  const editing = !step && !playing;
  const original = !ranges.size && positions.ally === base.ally.pieces && positions.enemy === base.enemy.pieces;
  const focus = results.find(row => duelKey(row.source) === selected) ?? results[0];
  const unit = focus.source;
  const focused = duelKey(unit);
  const pressure = duelPressure(results).filter(row => row.total);
  const incoming = unit.side === "ally" ? results.filter(row => row.targets.includes(unit)) : [];
  const spell = spellChoice && spellView(frame, unit, spellChoice);
  const casters = results.map(r => r.source).filter(hasSpell);
  const tools = ["aurora", "alistar"].map(id => unit.unitId === id ? unit :
    casters.find(p => p.unitId === id && p.side === unit.side) ?? casters.find(p => p.unitId === id))
    .filter((p): p is DuelPiece => !!p);
  function startSpell(caster?: DuelPiece) {
    pause();
    setMoving(false);
    setSpellChoice(caster ? {} : undefined);
    if (caster) setSelected(duelKey(caster));
  }
  function aim(cell: number, target?: DuelPiece) {
    pause();
    if (!spell) return;
    if (target) setSpellChoice({ ...spellChoice, target: spell.aimed && target === spell.target ? undefined : duelKey(target) });
    else setSpellChoice({ ...spellChoice, landing: spell.pinned && spell.landing === cell ? undefined : cell });
  }
  const blocked = focus.reason === "blocked" ? "当前被挡住，需等空位" : focus.reason === "random" ? "鱼骨头随机选敌"
    : focus.reason === "unknown" ? "射程待核实" : "暂无目标";

  function edit(action: DuelEdit["action"], trial?: DuelAdvice) {
    setHistory(stack => [...stack.slice(-19), { action, base, positions, ranges, selected, side, trial, spellChoice }]);
    rewind();
    setSpellChoice(undefined);
    setMoving(false);
  }
  function undo() {
    if (!previous) return;
    rewind();
    setMoving(false);
    setBase(previous.base);
    setPositions(previous.positions);
    setRanges(previous.ranges);
    setSelected(previous.selected);
    setSpellChoice(previous.spellChoice);
    if (previous.action === "换阵") {
      setSide(previous.side);
      setQuery("");
    }
    setHistory(stack => stack.slice(0, -1));
  }
  function applyTip() {
    if (!advice) return;
    if (trial) return undo();
    edit("试摆", advice);
    setPositions({ ...positions, ally: duelMove(positions.ally, advice.piece.position, advice.to) });
    setSelected(duelKey(advice.ready?.piece ?? advice.piece));
  }
  function choose(board: Board) {
    if (base[side].id === board.id) return;
    edit("换阵");
    setBase({ ...base, [side]: board });
    setPositions({ ...positions, [side]: board.pieces });
    setRanges(new Map([...ranges].filter(([key]) => !key.startsWith(side + ":"))));
    if (unit.side === side) setSelected(side + ":" + preferred(board).instanceId);
  }
  function select(piece: DuelPiece, pickUp = false) {
    pause();
    setSelected(duelKey(piece));
    setSpellChoice(undefined);
    setMoving(editing && pickUp && (!moving || focused !== duelKey(piece)));
  }
  function move(piece: DuelPiece, to: number) {
    if (!editing || piece.position === to) return;
    edit("换位");
    setPositions({ ...positions, [piece.side]: duelMove(positions[piece.side], piece.position, to) });
    setSelected(duelKey(piece));
  }
  function reset() {
    if (original) {
      rewind();
      setMoving(false);
      return;
    }
    edit("重置");
    setPositions({ ally: base.ally.pieces, enemy: base.enemy.pieces });
    setRanges(new Map());
  }

  return <div className="duel-layout">
    <section className="duel-picker">
      <div className="duel-controls">{sides.map(s =>
        <button key={s} type="button" className="btn secondary sm" aria-pressed={side === s}
          onClick={() => { setSide(s); setQuery(""); }}>选{sideName[s]}</button>)}
      </div>
      <div className="duel-search">
        <input ref={search} type="search" value={query} onChange={event => setQuery(event.target.value)}
          placeholder="搜阵容或棋子" aria-label="搜阵容或棋子" onKeyDown={event => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Escape" && query) { event.preventDefault(); setQuery(""); }
            if (event.key === "Enter" && query.trim() && options.length) {
              event.preventDefault();
              choose(options[0]);
              event.currentTarget.blur();
            }
          }} />
        {query && <button type="button" aria-label="清空搜索" onClick={() => {
          setQuery("");
          search.current?.focus();
        }}><X size={16} aria-hidden /></button>}
      </div>
      <select className="duel-options" aria-label="选择阵容" value={matchesCurrent ? current.id : ""}
        onChange={event => { const board = options.find(b => b.id === event.target.value); if (board) choose(board); }}>
        <option disabled value="">{options.length ? "选择阵容" : "没有匹配阵容"}</option>
        {options.map(board => <option key={board.id} value={board.id}>{board.title}</option>)}
      </select>
      <div className="duel-list">
        {options.map(board =>
          <button type="button" key={board.id} aria-pressed={current === board} onClick={() => choose(board)}>
            <Portrait piece={preferred(board)} /><span><strong>{board.title}</strong>
              {(board !== current || !canSwitchVariant) && <small>{levelLabel(board)}</small>}
            </span>
          </button>)}
        {!options.length && <p role="status">没有匹配阵容，已保留当前棋盘</p>}
      </div>
      {canSwitchVariant && <select className="duel-variant" aria-label={sideName[side] + "棋盘"}
        value={matchesCurrent ? base[side].id : ""} disabled={!matchesCurrent}
        onChange={event => {
          const board = variants.find(b => b.id === event.target.value);
          if (!board) return;
          if (query && !comparisonChoices([board], unitMap, query).length) setQuery("");
          choose(board);
        }}>
        {!matchesCurrent && <option value="">{options.length ? "请先选择阵容" : "当前棋盘保留"}</option>}
        {variants.map(b => <option key={b.id} value={b.id}>{levelLabel(b)}</option>)}
      </select>}
      {side === "ally" && draft.pieces.length > 0 && base.ally.id !== draft.id &&
        <button type="button" className="btn secondary sm duel-use-draft" onClick={() => {
          setQuery("");
          choose(draft);
        }}>用编辑器当前盘</button>}
      <div className="duel-own">
        <strong>我方棋子</strong>
        <div>{positions.ally.map(piece =>
          <button type="button" key={piece.instanceId} title={name(piece)}
            aria-label={"查看" + name(piece)} aria-pressed={focused === "ally:" + piece.instanceId}
            onClick={() => { startSpell(); setSelected("ally:" + piece.instanceId); }}>
            <Portrait piece={piece} />
          </button>)}</div>
      </div>
    </section>
    <section className="duel-stage">
      {sides.map(s => <div className={"duel-side duel-" + s} key={s}>
        <b title={labels[s]}>{sideName[s]} · {labels[s]}</b>
        <small>{usedPopulation(positions[s])} 人口</small>
        <button type="button" aria-label={"左右镜像" + sideName[s]} onClick={() => {
          edit("镜像");
          if (spell) setSpellChoice({});
          setPositions({ ...positions, [s]: duelMirror(positions[s]) });
        }}><FlipHorizontal2 size={15} aria-hidden />镜像</button>
      </div>)}
      <DuelField frame={frame} step={step} animate={animate} focus={unit} editing={editing} moving={editing && moving}
        only={only} select={select} move={move} spell={spell} aim={aim} />
      <div className="duel-tools">
        {tools.length > 0 && !moving ? <div className="duel-modes" role="group" aria-label="推演方式">
          <button type="button" aria-pressed={!spell} onClick={() => startSpell()}>普攻</button>
          {tools.map(caster => <button type="button" key={duelKey(caster)}
            aria-pressed={!!spell && unit === caster} onClick={() => startSpell(caster)}>
            {caster.side === "enemy" ? "敌方" : ""}{caster.unitId === "aurora" ? "阿萝拉扫线" : "牛头击飞"}
          </button>)}
          {spell && <strong aria-live="polite">{spell.kind === "sweep" ? "穿过" : "覆盖"} {spell.hits.length} 人</strong>}
        </div> : <div className="duel-hint">{!editing ? "回到开局可换位" :
          moving ? name(unit) + " · 点亮格移动或换位" : "点棋子看目标，再点同侧格换位"}</div>}
        {moving ? <button type="button" className="duel-revert" onClick={() => setMoving(false)}>
          <X size={14} aria-hidden />取消换位
        </button> : previous && (!trial || spell) && <button type="button" className="duel-revert" onClick={undo}>
          <Undo2 size={14} aria-hidden />撤销{previous.action}
        </button>}
      </div>
      <div className="duel-player" onClick={() => setMoving(false)}>{controls}</div>
    </section>
    <section className="duel-inspector">
      {spell ? <div className="duel-skill-panel">
        <div className="duel-skill-top">
          <Portrait piece={unit} />
          <div><h3>{name(unit)} · {spell.kind === "sweep" ? "扫线" : "击飞"}</h3>
            <small>{spell.kind === "sweep" ? (spell.pinned ? "指定落点" : "试算落点") + " · 闪烁 " + spell.jump + " 格" :
              (spell.aimed ? "指定目标" : spell.example ? "示意中心" : "普攻候选") + " · 周围 3 格"}</small>
          </div>
        </div>
        <b>{spell.kind === "sweep" ? "朝向" : "中心"}　{name(spell.target)} · {spell.kind === "sweep" ? "穿过" : "覆盖"} {spell.hits.length} 人</b>
        <div className="duel-skill-hits">{spell.hits.map(hit => <span key={duelKey(hit)}>
          <Portrait piece={hit} />{name(hit)}</span>)}</div>
        {spell.grazes.length > 0 && <small>虚框擦边　{spell.grazes.map(p => name(p)).join("、")}</small>}
        <small>{spell.kind === "sweep" ? "点青色圆点选落位，点对手定方向。只看直线覆盖，未区分血量。" :
          "点对手切换中心。只看这一刻的范围，不判断能否出手。"}</small>
        <div className="duel-controls">
          {(spell.pinned || spell.aimed) && <button type="button" className="btn secondary sm" onClick={() => startSpell(unit)}>恢复试算</button>}
          <button type="button" className="btn secondary sm" onClick={() => startSpell()}>回到普攻</button>
        </div>
      </div> : <>
      <DuelTip advice={advice} blocked={blockedAllies} undo={!!trial} apply={applyTip} />
      <h3>{step ? "第 " + step + " 步" : "开局"}普攻候选</h3>
      <div className="duel-target" aria-live="polite">
        <div><small>{sideName[unit.side]}</small><Portrait piece={unit} /><strong>{name(unit)}</strong></div>
        <ArrowRight size={19} aria-hidden />
        {!focus.targets.length ? <small>{blocked}</small> : <div>
          <small>{sideName[focus.targets[0].side]}</small>
          <div className="duel-targets">{focus.targets.map(t =>
            <button type="button" key={t.cell} aria-label={"查看" + sideName[t.side] + name(t)} onClick={() => select(t)}>
              <Portrait piece={t} /><strong>{name(t)}</strong>
            </button>)}</div>
        </div>}
      </div>
      <div className="duel-facts">
        <label>射程<select aria-label="试算普攻射程" value={ranges.get(focused) ?? ""} onChange={event => {
          edit("射程");
          const next = new Map(ranges);
          if (event.target.value) next.set(focused, Number(event.target.value));
          else next.delete(focused);
          setRanges(next);
        }}>
          <option value="">{duelRange(unit) ? duelRange(unit) + " 格" : "未知"}</option>
          {[1,2,3,4,5,6,7,8,9,10].filter(n => n !== duelRange(unit)).map(n => <option key={n} value={n}>试 {n} 格</option>)}
        </select></label>
        {focus.steps !== undefined && <span>相距 {focus.distance} 格 · {frame.waiting.includes(unit.cell) ?
          "同格争位，等下一步" : focus.steps ? "最短 " + focus.steps + " 步" : "已在射程"}</span>}
        {focus.targets.length > 1 ? <b>并列候选</b> : focus.reason === "role" && <b>同格距 · 职责优先</b>}
      </div>
      <div className="duel-threats">
        <div className="duel-pressure-head"><h3>我方承压</h3><small>单独</small><small>并列</small></div>
        {pressure.length === 0 && <small>暂无</small>}
        {pressure.map(({ source, single, tied }) => <button type="button" key={duelKey(source)}
          aria-pressed={source === unit} aria-label={name(source) + "，单独锁定 " + single + " 人，并列候选 " + tied + " 人"}
          onClick={() => select(source)}>
          <span><Portrait piece={source} />{name(source)}</span>
          <b>{single || "–"}</b><b>{tied || "–"}</b>
        </button>)}
      </div>
      {incoming.length > 0 && <div className="duel-incoming" aria-live="polite">
        <strong>瞄准{name(unit)}的敌人</strong>
        {[false, true].map(tied => {
          const names = incoming.filter(row => (row.targets.length > 1) === tied).map(row => name(row.source));
          return names.length ? <span key={String(tied)}>{tied ? "并列候选" : "单独锁定"}　{names.join("、")}</span> : null;
        })}
      </div>}
      <div className="duel-legend"><span>我方候选</span><span>敌方候选</span></div>
      <div className="duel-actions">
        <button type="button" className="btn secondary sm" aria-pressed={only} onClick={() => setOnly(!only)}>只看选中棋子</button>
        <button type="button" className="btn secondary sm" onClick={reset}
          disabled={editing && original}>
          <RotateCcw size={14} aria-hidden />重置站位</button>
      </div>
      </>}
      <details><summary>推演规则与限制</summary>
        <p>每步最多走一格，空出的位置下步可用。按进入射程的最短步数、格距和中心距重新索敌，同距考虑职责与相邻坦克。虚线指向普攻候选，脚印标出下一格。</p>
        <p>并列目标全保留，等长路线只演示一种。同格先让可走方向少、离目标近的棋子走，仍相同则双方轮流优先。停步或重复时结束，最多 12 步。</p>
        <p>试摆只比较我方相邻空格。承压按唯一候选和并列候选分开计数。仅计疾射火炮和鱼骨头的射程变化，鱼骨头不画固定目标。</p>
        {tools.length > 0 && <p>阿萝拉可选 4 格内空位，朝一名敌人画射线，距线不超过 ¼ 格算穿过，¼ 至 ½ 格算擦边。优先穿过更多人，再看擦边人数和短跳。牛头以目标为中心数 3 格，普攻并列时可点选另一名。范围仅作几何示意。</p>}
        <p>一步不对应游戏时间。未模拟实际施法、召唤物、强化变身、伤害与胜负。</p>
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
    action={<span className="duel-preview">开局走位推演 · 试摆不写回</span>}>
    {boards === undefined ? <p role="status">正在读取公开棋盘…</p> : !boards?.length ?
      <p role="alert">{boards ? "暂无公开棋盘" : "暂时读不到棋盘"}
        <button type="button" className="btn secondary sm" onClick={() => { setBoards(undefined); setAttempt(n => n + 1); }}>重试</button></p>
      : <Matchup boards={boards} {...props} />}
  </MatrixDialog>;
}
