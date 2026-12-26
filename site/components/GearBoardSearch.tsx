"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { season, unitMap } from "@/data";
import type { CompareBoard } from "@/domain/guide-compare";
import { gearBoardMatches, type GearPeek } from "@/domain/gear-board-browser";
import { smallPortrait } from "@/domain/small-portrait.mjs";
import { emptyTeam } from "@/domain/team";
import { sameEdition } from "@/domain/version-updates";
import type { SearchGearDetail, SiteSearchContext, SiteSearchHit } from "@/domain/site-search";
import { formatGameCount } from "@/lib/game-count";
import { GuideEditorLink } from "./GuideEditorLink";
import GuideBoardPeek from "./GuideBoardPeek";
import "./gear-board-search.css";

type GearProps = {
  hit: SiteSearchHit; gear: SearchGearDetail; context: SiteSearchContext; view: GearPeek;
  change: (next?: GearPeek) => void;
  onReady: () => void;
};

export default function GearBoardSearch({hit, gear, context, view, change, onReady}: GearProps) {
  const [template] = useState(emptyTeam);
  const [boards, setBoards] = useState<CompareBoard[] | null>();
  const [attempt, setAttempt] = useState(0);
  const choices = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => { controller.abort(); setBoards(null); }, 15000);
    fetch("/api/guides/compare", {signal:controller.signal}).then(async response => {
      if (!response.ok) throw new Error();
      const payload = await response.json();
      if (!Array.isArray(payload.boards) || !sameEdition(payload.edition, season.id)) throw new Error();
      if (!controller.signal.aborted) setBoards(payload.boards);
    }).catch(() => { if (!controller.signal.aborted) setBoards(null); }).finally(() => clearTimeout(timer));
    return () => { clearTimeout(timer); controller.abort(); };
  }, [attempt]);
  const holders = view.related ? gear.holders : gear.carries;
  const matches = gearBoardMatches(boards ?? [], unitMap, context, view, holders.map(row => row.id));
  const levels = [...new Set(matches.map(({board}) => board.level))].sort((a,b) => a-b);
  const selected = matches.find(row => row.board.id === view.board);
  const level = view.level ?? (levels.includes(8) ? 8 : levels[0]);
  const options = matches.filter(row => row.board.level === level);
  const current = options.find(row => row.board.id === view.board) ??
    options.find(row => row.board.guide === selected?.board.guide) ?? options[0];
  const board = current?.board;
  useLayoutEffect(() => {
    if (boards) onReady();
  }, [boards, onReady]);
  useLayoutEffect(() => {
    const list = choices.current;
    const row = list?.querySelector("button[aria-pressed=true]");
    if (!row || !list) return;
    const rect = row.getBoundingClientRect(), frame = list.getBoundingClientRect();
    if (rect.top < frame.top || rect.bottom > frame.bottom) {
      list.scrollTop += rect.top - frame.top - 2;
    }
  }, [board?.id]);
  const mode = view.related ? "按使用者匹配" : "实戴棋盘";
  return <section className="gear-browser" aria-label={hit.name + "棋盘快看"}>
    <header>
      {hit.image && <img src={hit.image} width={32} height={32} alt="" />}
      <strong>{hit.name}</strong>
      <span>{mode}</span>
      <button type="button" onClick={() => change()}>返回搜索结果</button>
    </header>
    <div className="gear-browser-users">
      <span>{!view.related ? "主 C 候选" : gear.holderOrder === "mean" ? "携带均名" : "携带场数"}</span>
      <button type="button" aria-pressed={!view.unit} onClick={() => change({ ...view, unit: undefined })}>全部</button>
      {holders.map(holder => <button type="button" key={holder.id} aria-pressed={holder.id === view.unit}
        onClick={() => change({ ...view, unit: view.unit === holder.id ? undefined : holder.id })}>
        {holder.image && <img src={holder.image} alt="" width={26} height={26} />}
        <span>{holder.name}{view.related && <small>{holder.mean != null && holder.mean.toFixed(2) + " · "}{formatGameCount(holder.games)} 场</small>}</span>
      </button>)}
    </div>
    {boards === undefined ? <p role="status">正在读取公开棋盘…</p> : boards === null
      ? <p role="status">暂时读不到棋盘。<button type="button" onClick={() => {setBoards(undefined);setAttempt(n => n+1);}}>重试</button></p>
      : <>
      {!!levels.length && <div className="gear-browser-levels">
        {[...new Set([...levels, ...(level == null ? [] : [level])])].sort((a,b) => a-b).map(l =>
          <button key={l} type="button" aria-pressed={l === level} onClick={() => change({ ...view, board: board?.id, level:l })}>{l} 级</button>)}
        <span>{options.length} 盘</span>
      </div>}
      {!board ? <p role="status">{level ? level+" 级" : ""}暂无{view.related ? "匹配的攻略" : "实戴棋盘"}。</p> :
      <div className="gear-browser-main">
        <div ref={choices} className="gear-browser-choices" aria-label="匹配棋盘">
          {options.map(({board: candidate, users, worn}) => <button type="button" key={candidate.id}
            aria-pressed={candidate.id === board.id} onClick={() => change({ ...view, board: candidate.id })}>
            <strong>{candidate.title}</strong>
            <small>{candidate.name} · {users.map(id => unitMap.get(id)?.name).join("、")}{worn ? "实戴" : "在场"}</small>
            <span>{candidate.pieces.map(p => {
              const unit = unitMap.get(p.unitId);
              return unit && <img key={p.instanceId} src={smallPortrait(unit.image)} alt={unit.name} title={unit.name}
                data-held={users.includes(unit.id) || undefined} width={25} height={25} loading="lazy" />;
            })}</span>
          </button>)}
        </div>
        <GuideBoardPeek board={board} data={season} focusItem={hit.id}
          controls={<><strong>{board.title}</strong><span>{board.name}</span></>}
          note={<><b>{current.worn ? "实戴" : "适配候选"}</b>{current.users.map(id => unitMap.get(id)?.name).join("、")}</>}
          actions={<>
            <a data-search-result data-search-result-type="guide" href={board.href}>查看攻略 →</a>
            <GuideEditorLink duel team={{ ...template, ...board }} title={board.title} href={board.href} />
          </>} />
      </div>}
    </>}
  </section>;
}
