"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRightLeft, X } from "lucide-react";
import { season, unitMap, itemMap } from "@/data";
import type { Section } from "@/domain/document";
import { comparisonBoards, comparisonChoices, compareRosters, type CompareBoard } from "@/domain/guide-compare";
import { equipmentLabel } from "@/domain/guide-equipment";
import { sameEdition } from "@/domain/version-updates";
import type { Piece } from "@/domain/types";
import { Board } from "./Board";
import { ItemIcon } from "./ItemIcon";

const storageKey = "tft-board-comparison:" + season.id;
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

function ComparisonSide({ label, board, opposite, boards, onPick }: {
  label: string; board?: CompareBoard; opposite?: CompareBoard; boards: CompareBoard[]; onPick: (id: string) => void;
}) {
  const [search, setSearch] = useState("");
  const [picking, setPicking] = useState(false);
  const choosing = !board || picking;
  const choices = useMemo(() => choosing ? comparisonChoices(boards, unitMap, search, opposite) : [],
    [boards, choosing, search, opposite]);
  function pick(id: string) {
    onPick(id);
    setSearch("");
    setPicking(false);
  }
  return <section aria-label={label} className="gc-side">
    <div className="gc-heading">
      <strong>{label}</strong>
      {board && !picking && <><h3>{board.title}</h3><button type="button" onClick={() => setPicking(true)}
        aria-label={"更换" + label}>更换阵容</button></>}
      {board && picking && <button type="button" onClick={() => setPicking(false)}>取消更换</button>}
    </div>
    {choosing ? <>
      <input type="search" aria-label={"搜索" + label} value={search} placeholder="搜阵容或英雄，如 寒冰"
        onChange={event => setSearch(event.target.value)} maxLength={60} />
      {choices.length ? <ul className="gc-choices">{choices.map(({ board: candidate, shared }) =>
        <li key={candidate.id}><button type="button" onClick={() => pick(candidate.id)}>
          <b>{candidate.title}</b><span>{candidate.level} 人口</span>
          {opposite && <span>共用 {shared} 人</span>}
        </button></li>)}</ul> : <p role="status">没有匹配的棋盘，请换个关键词。</p>}
    </> : <>
      <div className="gc-route">
        <select value={board.id} aria-label={label + "人口和变阵"} onChange={event => pick(event.target.value)}>
          {boards.filter(b => b.guide === board.guide).map(b =>
            <option key={b.id} value={b.id} disabled={b.id === opposite?.id}>{b.level} 人口 · {b.name}</option>)}
        </select>
        <a href={board.href} aria-label={"查看" + label + "攻略"}>查看攻略 ↗</a>
      </div>
      <div className="read-board"><Board data={season} pieces={board.pieces} flexSlots={board.flexSlots}
        instrumentPositions={board.instrumentPositions} selectedId={null} targeting={null} onCell={() => {}} readOnly /></div>
      <ul className="gc-gear">{board.pieces.filter(piece => piece.items.length > 0).map(piece =>
        <li key={piece.instanceId}><b>{pieceName(piece)} · {piece.stars}星</b><Gear piece={piece} /></li>)}</ul>
    </>}
  </section>;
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

function Comparison({ boards, start }: { boards: CompareBoard[]; start?: string }) {
  const [pair, setPair] = useState(() => {
    const valid = (id: string) => boards.some(board => board.id === id);
    let saved: string[] = [];
    try {
      saved = (sessionStorage.getItem(storageKey) ?? "").split(",").filter(valid);
    } catch { /* Private browsing can disable session storage. */ }
    return start && valid(start) ? [start, ...saved.filter(id => id !== start)].slice(0, 2) : saved.slice(0, 2);
  });
  useEffect(() => {
    try { sessionStorage.setItem(storageKey, pair.join(",")); } catch { /* Local comparison still works. */ }
  }, [pair]);
  const [left, right] = pair.map(id => boards.find(board => board.id === id));
  return <>
    <div className="gc-tools">
      <button type="button" disabled={!left || !right} onClick={() => setPair([right!.id, left!.id])}>
        <ArrowRightLeft size={15} aria-hidden />交换两盘</button>
      <button type="button" disabled={!left && !right} onClick={() => setPair([])}>清空</button>
    </div>
    {left && right && <Changes left={left} right={right} />}
    <div className="gc-columns">
      <ComparisonSide key={"a-" + pair[0]} label="当前盘" board={left} opposite={right} boards={boards}
        onPick={id => setPair(right ? [id, right.id] : [id])} />
      <ComparisonSide key={"b-" + pair[1]} label="目标盘" board={right} opposite={left} boards={boards}
        onPick={id => setPair([left?.id ?? "", id])} />
    </div>
  </>;
}

export default function GuideCompareDialog({ sections, start, onClose }: {
  sections?: Section[]; start?: string; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [boards, setBoards] = useState<CompareBoard[] | null | undefined>(() =>
    sections ? comparisonBoards(sections, season.id) : undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);
  useEffect(() => {
    if (sections) return;
    const controller = new AbortController();
    const timeout = setTimeout(() => { controller.abort(); setBoards(null); }, 7500);
    fetch("/api/guides/compare", { signal: controller.signal }).then(async result => {
      if (!result.ok) throw new Error();
      const data = await result.json();
      if (!Array.isArray(data.boards) || !sameEdition(data.edition, season.id)) throw new Error();
      if (!controller.signal.aborted) setBoards(data.boards);
    }).catch(() => { if (!controller.signal.aborted) setBoards(null); }).finally(() => clearTimeout(timeout));
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [sections, attempt]);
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
        : <Comparison boards={boards} start={start} />}
    </div>
  </dialog>;
}
