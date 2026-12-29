"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { season, unitMap, itemMap } from "@/data";
import { comparisonChoices, compareRosters, type CompareBoard } from "@/domain/guide-compare";
import { equipmentLabel } from "@/domain/guide-equipment";
import { sameEdition } from "@/domain/version-updates";
import type { Piece, Unit } from "@/domain/types";
import { unitSearchNames } from "@/domain/unit-search.mjs";
import { formatGameCount } from "@/lib/game-count";
import { Board } from "./Board";
import { boardDetailName } from "@/domain/board-label";
import { ItemIcon } from "./ItemIcon";

// Keep full names in the roster and accessible cell labels when the board is too narrow.
const narrowLabel = (unit: Unit) => unitSearchNames(unit).find(name => /^(?:[\u3400-\u9fff]{2,3}|[A-Z]{2})$/.test(name));
const pieceName = (p: Piece) => unitMap.get(p.unitId)?.name ?? p.unitId;
const names = (pieces: Piece[]) => pieces.map(pieceName).join("、") || "无";
const cell = (p: Piece) => Math.floor(p.position / 7) + 1 + "排" + (p.position % 7 + 1) + "格";

function Gear({ items }: { items: string[] }) {
  return <span className="gc-items">{items.length ? items.map((id, index) => {
    const item = itemMap.get(id);
    return <span key={index} title={item?.name ?? id} className="gc-item"><ItemIcon item={item} size={20} />
      {item ? equipmentLabel(item) : id}</span>;
  }) : "无装备"}</span>;
}

const percent = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
function rate(value?: number) {
  if (value === undefined) return "—";
  return value > 0 && value < 0.001 ? "<0.1%" : percent.format(value);
}

function BoardView({ board, paired = [] }: { board: CompareBoard; paired?: Piece[] }) {
  const stats = board.stats;
  const otherHolders = board.pieces.filter(piece => piece.items.length && !paired.includes(piece));
  return <>
    <div className="gc-performance" aria-live="polite">
      {stats ? <dl className="gc-stats" aria-label={board.title + "战绩"}>
        <div title={stats.scope}><dt>{stats.label}</dt><dd>{stats.mean.toFixed(2)}</dd></div>
        <div><dt>前四率</dt><dd>{rate(stats.topFourRate)}</dd></div>
        <div><dt>登顶率</dt><dd>{rate(stats.winRate)}</dd></div>
        <div title={stats.games + " 场"}><dt>场次</dt><dd>{formatGameCount(stats.games)}</dd></div>
      </dl> : <p>暂无本版体系数据</p>}
    </div>
    <div className="read-board"><Board data={season} pieces={board.pieces} flexSlots={board.flexSlots}
      instrumentPositions={board.instrumentPositions} selectedId={null} targeting={null} onCell={() => {}} readOnly narrowLabel={narrowLabel} /></div>
    <ul className="gc-gear">{[...paired, ...otherHolders].map(piece =>
      <li key={piece.instanceId}><b>{pieceName(piece)} · {piece.stars}星</b><Gear items={piece.items} /></li>)}</ul>
  </>;
}

function Changes({ diff }: { diff: ReturnType<typeof compareRosters> }) {
  const { kept, removed, added, fewer, more } = diff;
  const changed = kept.filter(row => row.gear || row.moved || row.stars);
  const counts = (["gear", "moved", "stars"] as const).flatMap(key => {
    const count = changed.filter(row => row[key]).length;
    const label = { gear: "换装", moved: "换位", stars: "星级变化" }[key];
    return count ? [count + " 人" + label] : [];
  });
  const retained = <span><b>保留 {kept.length} 人</b>{kept.length > 0 && names(kept.map(row => row.from))}</span>;
  return <section className="gc-changes" aria-label="转阵变化">
    <div className="gc-roster" aria-live="polite">
      <div><p><b>换下</b>{names(removed)}</p>
        {fewer.length > 0 && <p><b>少用</b><Gear items={fewer} /></p>}</div>
      <div><p><b>补上</b>{names(added)}</p>
        {more.length > 0 && <p><b>多用</b><Gear items={more} /></p>}</div>
    </div>
    {changed.length ? <details>
      <summary>{retained}<span>{counts.join(" · ")}<ChevronDown size={16} aria-hidden /></span></summary>
      <div className="gc-breakdown">
        {changed.some(row => row.moved || row.stars) && <div>
          {changed.map(({ from, to, stars, moved }) => (moved || stars) && <div key={from.instanceId} className="gc-change">
            <b>{pieceName(from)}</b>
            {moved && <span>{cell(from)} → {cell(to)}</span>}
            {stars && <span>{from.stars} 星 → {to.stars} 星</span>}
          </div>)}
        </div>}
        {changed.some(row => row.gear) && <div>
          {changed.map(({ from, to, gear }) => gear && <div key={from.instanceId} className="gc-change gc-loadout">
            <b>{pieceName(from)}</b>
            <Gear items={from.items} /><span>→</span><Gear items={to.items} />
          </div>)}
        </div>}
      </div>
    </details> : <p>{retained}</p>}
  </section>;
}

function Heading({ samples = [], onClose }: { samples?: CompareBoard[]; onClose: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const available = samples.some(board => board.stats);
  return <>
    <header><h2>对比阵容</h2>
      {available && <button type="button" className="gc-scope-toggle" aria-expanded={expanded}
        onClick={() => setExpanded(!expanded)}>全人口战绩<ChevronDown size={16} aria-hidden /></button>}
      <button type="button" aria-label="关闭阵容对比" onClick={onClose}><X size={20} aria-hidden /></button>
    </header>
    {expanded && available && <div className="gc-scope">
      {samples.map(({ id, title, stats }) => <p key={id}>
        <b>{title}</b>{stats ? [stats.scope !== title && stats.scope, stats.games.toLocaleString("zh-CN") + " 场"]
          .filter(Boolean).join(" · ") : "暂无本版体系数据"}
      </p>)}
    </div>}
  </>;
}

function caption(board: CompareBoard) {
  return [board.level + " 人口", boardDetailName(board.name, board.level, board.title)].filter(Boolean).join(" · ");
}

function Comparison({ boards, current, onClose }: { boards: CompareBoard[]; current: CompareBoard; onClose: () => void }) {
  const [target, setTarget] = useState<CompareBoard>();
  const [picking, setPicking] = useState(true);
  const [search, setSearch] = useState("");
  const [sameLevel, setSameLevel] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const change = useRef<HTMLButtonElement>(null);
  const lastScroll = useRef(0);
  const choices = useMemo(() => picking ? comparisonChoices(boards, unitMap, search, {
    source: current, level: sameLevel ? current.level : undefined,
  }) : [], [boards, current, search, sameLevel, picking]);
  const variants = target ? boards.filter(b => b.guide === target.guide && b.id !== current.id) : [];
  const diff = target && !picking ? compareRosters(current, target) : undefined;
  const paired = diff?.kept.filter(({ from, to }) => from.items.length && to.items.length);
  function choose(board: CompareBoard) {
    lastScroll.current = list.current?.scrollTop ?? 0;
    setTarget(board);
    setPicking(false);
  }
  function resetList() {
    if (list.current) list.current.scrollTop = 0;
  }
  useLayoutEffect(() => {
    const control = picking ? field.current : change.current;
    control?.focus({ preventScroll: true });
    if (picking) {
      field.current?.select();
      if (list.current) list.current.scrollTop = lastScroll.current;
    }
    control?.closest("dialog")?.scrollTo(0, 0);
  }, [picking]);
  return <>
    <Heading samples={target && !picking ? [current, target] : [current]} onClose={onClose} />
    {target && diff && <Changes diff={diff} />}
    <div className="gc-columns" data-picking={picking || undefined}>
      <section aria-label="当前盘" className="gc-side">
        <div className="gc-heading"><strong>当前盘</strong><h3>{current.title}</h3></div>
        <div className="gc-route">{caption(current)}</div>
        <BoardView board={current} paired={paired?.map(row => row.from)} />
      </section>
      <section aria-label="目标盘" className="gc-side">
        <div className="gc-heading">
          <strong>目标盘</strong>
          {target && !picking ? <><h3>{target.title}</h3>
            <button type="button" ref={change} onClick={() => setPicking(true)}>更换阵容</button></> :
            target && <button type="button" onClick={() => choose(target)}>返回{target.title} · {target.level} 人口</button>}
        </div>
        {target && !picking ? <>
          <div className="gc-route">
            {variants.length === 1 ? caption(target) :
              <select value={target.id} aria-label="目标盘人口和变阵"
                onChange={event => setTarget(variants.find(b => b.id === event.target.value))}>
                {variants.map(b => <option key={b.id} value={b.id}>{caption(b)}</option>)}
              </select>}
            <a href={target.href}>查看攻略 ↗</a>
          </div>
          <BoardView board={target} paired={paired?.map(row => row.to)} />
        </> : <>
          <div className="gc-filters">
            <input ref={field} type="search" aria-label="搜索目标盘" value={search} placeholder="搜阵容或英雄，如 寒冰"
              onChange={event => { setSearch(event.target.value); resetList(); }} maxLength={60}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Escape") { event.preventDefault(); onClose(); }
                if (event.key === "Enter" && choices[0]) {
                  event.preventDefault();
                  choose(choices[0].board);
                }
                if (event.key === "ArrowDown" && choices.length) {
                  event.preventDefault();
                  list.current?.querySelector("button")?.focus();
                }
              }} />
            <button type="button" aria-pressed={sameLevel} onClick={() => { setSameLevel(!sameLevel); resetList(); }}>
              仅 {current.level} 人口
            </button>
          </div>
          {choices.length ? <ul ref={list} className="gc-choices">{choices.map(({ board, shared }, index) =>
            <li key={board.id}><button type="button" onClick={() => choose(board)}
              onKeyDown={event => {
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                event.preventDefault();
                const next = index + (event.key === "ArrowDown" ? 1 : -1);
                if (next < 0) field.current?.focus();
                else list.current?.children[next]?.querySelector("button")?.focus();
              }}>
              <span><b>{board.title}</b>{boardDetailName(board.name, board.level, board.title)}</span>
              <span>{board.level} 人口</span><span>共用 {shared} 人</span>
            </button></li>)}</ul> : <div className="gc-empty">
            <p role="status">{sameLevel ? "没有匹配的 " + current.level + " 人口棋盘" : "没有匹配的棋盘"}</p>
            {search && <button type="button" onClick={() => { setSearch(""); field.current?.focus(); }}>清空搜索</button>}
            {sameLevel && <button type="button" onClick={() => setSameLevel(false)}>查看全部人口</button>}
          </div>}
        </>}
      </section>
    </div>
  </>;
}

export default function GuideCompareDialog({ start, onClose }: { start: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [boards, setBoards] = useState<CompareBoard[] | null>();
  const current = boards?.find(board => board.id === start);
  const [attempt, setAttempt] = useState(0);
  useLayoutEffect(() => {
    const panel = dialog.current!;
    const trigger = document.activeElement;
    panel.showModal();
    return () => {
      panel.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => { controller.abort(); setBoards(null); }, 7500);
    fetch("/api/guides/compare", { signal: controller.signal }).then(async result => {
      if (!result.ok) throw new Error();
      const data = await result.json();
      if (!Array.isArray(data.boards) || !sameEdition(data.edition, season.id)) throw new Error();
      if (!controller.signal.aborted) setBoards(data.boards);
    }).catch(() => { if (!controller.signal.aborted) setBoards(null); }).finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [attempt]);
  return <dialog ref={dialog} className="guide-compare-dialog" aria-label="对比阵容" onCancel={onClose}
    onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <div className="gc-body">
      {boards && boards.length >= 2 && current ? <Comparison boards={boards} current={current} onClose={onClose} />
        : <><Heading onClose={onClose} />
        {boards === undefined ? <p role="status">正在读取公开棋盘…</p>
        : boards === null ? <p role="alert">暂时读不到棋盘。<button type="button"
          onClick={() => { setBoards(undefined); setAttempt(n => n + 1); }}>重试</button></p>
        : boards.length < 2 ? <p>暂无可对比的公开棋盘。</p>
        : <p role="alert">当前棋盘已更新，请刷新攻略再对比。</p>}
      </>}
    </div>
  </dialog>;
}
