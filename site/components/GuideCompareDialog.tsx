"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import { season, unitMap, itemMap } from "@/data";
import { comparisonChoices, compareRosters, type CompareBoard, type ComparisonLine } from "@/domain/guide-compare";
import { equipmentLabel } from "@/domain/guide-equipment";
import { sameEdition } from "@/domain/version-updates";
import type { Piece } from "@/domain/types";
import { formatGameCount } from "@/lib/game-count";
import { Board } from "./Board";
import { ItemIcon } from "./ItemIcon";

const pieceName = (p: Piece) => unitMap.get(p.unitId)?.name ?? p.unitId;
const names = (pieces: Piece[]) => pieces.map(pieceName).join("、") || "无";
const cell = (p: Piece) => Math.floor(p.position / 7) + 1 + "排" + (p.position % 7 + 1) + "格";

function Gear({ piece }: { piece: Piece }) {
  return <span className="gc-items">{piece.items.length ? piece.items.map((id, index) => {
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

function PerformanceRow({ line, label }: { line?: ComparisonLine; label: string }) {
  return <tr>
    <th scope="row" title={line?.scope}>{line?.label ?? label}</th>
    {!line ? <td colSpan={4}>暂无样本</td> : <>
      {line.mean === undefined ? <td colSpan={3}>{line.games ? "样本不足" : "暂无样本"}</td> : <>
        <td><b>{line.mean.toFixed(2)}</b></td>
        <td>{rate(line.topFourRate)}</td>
        <td>{rate(line.winRate)}</td>
      </>}
      <td title={line.games + " 场"}>{line.small && line.mean !== undefined && <small>少量 </small>}{formatGameCount(line.games)}</td>
    </>}
  </tr>;
}

function BoardView({ board }: { board: CompareBoard }) {
  return <>
    <table className="gc-stats" aria-label={board.title + "战绩"} aria-live="polite">
      <thead><tr><th scope="col">本版战绩</th><th scope="col">均名</th><th scope="col">前四率</th>
        <th scope="col">登顶率</th><th scope="col">场次</th></tr></thead>
      <tbody>
        <PerformanceRow line={board.stats?.overall} label="阵容整体" />
        <PerformanceRow line={board.stats?.finish} label={board.level + "级结算"} />
      </tbody>
    </table>
    <div className="read-board"><Board data={season} pieces={board.pieces} flexSlots={board.flexSlots}
      instrumentPositions={board.instrumentPositions} selectedId={null} targeting={null} onCell={() => {}} readOnly /></div>
    <ul className="gc-gear">{board.pieces.filter(piece => piece.items.length > 0).map(piece =>
      <li key={piece.instanceId}><b>{pieceName(piece)} · {piece.stars}星</b><Gear piece={piece} /></li>)}</ul>
  </>;
}

function Changes({ left, right }: { left: CompareBoard; right: CompareBoard }) {
  const { kept, removed, added } = compareRosters(left, right);
  const changed = kept.filter(row => row.gear || row.moved || row.stars);
  return <section className="gc-changes" aria-label="转阵变化">
    <div className="gc-roster" aria-live="polite">
      <p><b>保留 {kept.length} 人</b>{names(kept.map(row => row.from))}</p>
      <p><b>换下</b>{names(removed)}</p>
      <p><b>补上</b>{names(added)}</p>
    </div>
    {changed.map(({ from, to, gear, stars, moved }) => <div key={from.instanceId} className="gc-change">
      <b>{pieceName(from)}</b>
      {stars && <span>{from.stars} 星 → {to.stars} 星</span>}
      {moved && <span>{cell(from)} → {cell(to)}</span>}
      {gear && <><Gear piece={from} />→<Gear piece={to} /></>}
    </div>)}
  </section>;
}

function Comparison({ boards, current }: { boards: CompareBoard[]; current: CompareBoard }) {
  const [target, setTarget] = useState<CompareBoard>();
  const [search, setSearch] = useState("");
  const choices = useMemo(() => target ? [] : comparisonChoices(boards, unitMap, search, current),
    [boards, current, search, target]);
  const variants = target ? boards.filter(b => b.guide === target.guide && b.id !== current.id) : [];
  const caption = (b: CompareBoard) => b.level + " 人口 · " + b.name;
  return <>
    {target && <Changes left={current} right={target} />}
    <div className="gc-columns">
      <section aria-label="当前盘" className="gc-side">
        <div className="gc-heading"><strong>当前盘</strong><h3>{current.title}</h3></div>
        <div className="gc-route">{caption(current)}</div>
        <BoardView board={current} />
      </section>
      <section aria-label="目标盘" className="gc-side">
        <div className="gc-heading">
          <strong>目标盘</strong>
          {target && <><h3>{target.title}</h3><button type="button" onClick={() => setTarget(undefined)}>更换阵容</button></>}
        </div>
        {target ? <>
          <div className="gc-route">
            {variants.length === 1 ? caption(target) :
              <select value={target.id} aria-label="目标盘人口和变阵"
                onChange={event => setTarget(variants.find(b => b.id === event.target.value))}>
                {variants.map(b => <option key={b.id} value={b.id}>{caption(b)}</option>)}
              </select>}
            <a href={target.href}>查看攻略 ↗</a>
          </div>
          <BoardView board={target} />
        </> : <>
          <input type="search" aria-label="搜索目标盘" value={search} placeholder="搜阵容或英雄，如 寒冰"
            onChange={event => setSearch(event.target.value)} maxLength={60} />
          {choices.length ? <ul className="gc-choices">{choices.map(({ board, shared }) =>
            <li key={board.id}><button type="button" onClick={() => setTarget(board)}>
              <b>{board.title}</b><span>{board.level} 人口</span><span>共用 {shared} 人</span>
            </button></li>)}</ul> : <p role="status">没有匹配的棋盘，请换个关键词。</p>}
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
  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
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
      <header><h2>对比阵容</h2>
        <button type="button" aria-label="关闭阵容对比" onClick={onClose}><X size={20} aria-hidden /></button>
      </header>
      {boards === undefined ? <p role="status">正在读取公开棋盘…</p>
        : boards === null ? <p role="alert">暂时读不到棋盘。<button type="button"
          onClick={() => { setBoards(undefined); setAttempt(n => n + 1); }}>重试</button></p>
        : boards.length < 2 ? <p>暂无可对比的公开棋盘。</p>
        : !current ? <p role="alert">当前棋盘已更新，请刷新攻略再对比。</p>
        : <Comparison boards={boards} current={current} />}
    </div>
  </dialog>;
}
