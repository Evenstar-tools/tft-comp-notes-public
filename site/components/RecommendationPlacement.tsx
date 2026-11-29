"use client";

import { Check, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { homeRecommendationGroupLimit, recommendationGroups, type RecommendationGroup } from "@/domain/guide-family-stats";
import { guideSearchKey } from "@/domain/guide-search";
import type { HomeFields } from "@/domain/owner-content";

export type RecommendationSlot = { sectionId: string; teamId: string; group: RecommendationGroup; title: string };
export type RecommendationChoice = RecommendationSlot & { boardTitle: string; image?: string; names: string[]; inheritedTiming?: string };
export type RecommendationRows = NonNullable<HomeFields["recommendations"]>;
export type ProjectPlacements = (rows: RecommendationRows) => RecommendationSlot[];

function insertBoard(rows: RecommendationRows, choice: RecommendationChoice, peers: RecommendationSlot[], position: number,
  choices: RecommendationChoice[]): RecommendationRows {
  const order = peers.map(row => row.teamId);
  order.splice(position - 1, 0, choice.teamId);
  const existing = rows.find(row => row.teamId === choice.teamId);
  const next = rows.flatMap(row => {
    if (row.teamId === choice.teamId) return [];
    // A guide has one seat per group. Keep a sibling board's copy and remove its competing manual seat.
    if (row.sectionId === choice.sectionId && row.override && row.override !== "exclude" &&
        choices.some(other => other.teamId === row.teamId && other.group === choice.group)) {
      return row.timing ? [{ sectionId: row.sectionId, teamId: row.teamId, timing: row.timing }] : [];
    }
    const index = order.indexOf(row.teamId);
    return [row.position !== undefined && index >= 0
      ? { ...row, position: Math.min(index + 1, homeRecommendationGroupLimit(choice.group)) } : row];
  });
  return [...next, { ...existing, sectionId: choice.sectionId, teamId: choice.teamId,
    override: existing?.override === "pin" ? "pin" : "include", position }];
}

export function RecommendationPlacement({ choices, rows, initialTeam, project, apply, close }: {
  choices: RecommendationChoice[]; rows: RecommendationRows; initialTeam?: string;
  project: ProjectPlacements; apply: (rows: RecommendationRows, teamId: string) => void; close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [teamId, setTeamId] = useState(initialTeam ?? "");
  const [beforeId, setBeforeId] = useState<string>();
  const results = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = results.current;
    const selected = list?.querySelector("input:checked")?.closest("label");
    if (!list || !selected) return;
    const frame = requestAnimationFrame(() => {
      const bounds = list.getBoundingClientRect();
      const row = selected.getBoundingClientRect();
      if (row.top < bounds.top || row.bottom > bounds.bottom) list.scrollTop += row.top - bounds.top;
    });
    return () => cancelAnimationFrame(frame);
  }, [teamId]);
  const needle = guideSearchKey(query);
  const matches = choices.filter(option => option.names.some(name => name.includes(needle)));
  const choice = matches.find(option => option.teamId === teamId);
  const before = useMemo(() => project(rows), [project, rows]);
  const existing = before.find(slot => slot.teamId === choice?.teamId);
  const peers = useMemo(() => {
    if (!choice) return [];
    const siblings = before.filter(slot => slot.group === choice.group && slot.sectionId !== choice.sectionId);
    // Let the homepage decide which families fit before offering insertion points.
    const trial = insertBoard(rows, choice, siblings, 1, choices);
    return project(trial).filter(slot => slot.group === choice.group && slot.teamId !== choice.teamId);
  }, [before, choice, choices, project, rows]);
  const currentIndex = existing && before.filter(slot => slot.group === existing.group).indexOf(existing);
  const anchor = beforeId ?? (currentIndex !== undefined ? peers[currentIndex]?.teamId : undefined);
  const anchorIndex = peers.findIndex(slot => slot.teamId === anchor);
  const position = Math.min(anchorIndex < 0 ? peers.length + 1 : anchorIndex + 1, homeRecommendationGroupLimit(choice?.group ?? "reroll"));
  const draft = useMemo(() => choice ? insertBoard(rows, choice, peers, position, choices) : undefined,
    [rows, choice, peers, position, choices]);
  const after = useMemo(() => draft ? project(draft) : [], [draft, project]);
  const group = after.filter(slot => slot.group === choice?.group);
  const landed = group.findIndex(slot => slot.teamId === choice?.teamId);
  const available = Boolean(choice && draft && landed === position - 1);
  const ready = available && currentIndex !== landed;
  const displaced = before.filter(slot => !after.some(other => other.teamId === slot.teamId));
  function select(id: string) { setTeamId(id); setBeforeId(undefined); }
  return <form className="owner-placement" onSubmit={event => {
    event.preventDefault();
    if (ready && draft && choice) apply(draft, choice.teamId);
  }}>
    <div className="owner-placement-body"><label className="owner-placement-search">搜索全部攻略
      <span><Search size={16} aria-hidden /><input type="search" value={query} placeholder="输入阵容名、棋盘名或别名"
        onChange={event => { setQuery(event.target.value); select(""); }} /></span>
    </label>
    <fieldset className="owner-placement-results" data-picked={choice ? true : undefined}><legend>选择棋盘</legend>
      <div ref={results}>{matches.map(option => <label key={option.teamId} className="owner-placement-option">
        <input type="radio" name="recommendation-board" checked={choice?.teamId === option.teamId} value={option.teamId}
          onChange={() => select(option.teamId)} />
        {option.image && <img src={option.image} width={32} height={32} loading="lazy" alt="" />}
        <span><strong>{option.boardTitle}</strong><small>{option.title}</small></span>
        {choice?.teamId === option.teamId && <Check size={16} aria-hidden />}
      </label>)}
      {!matches.length && <p role="status">没有匹配的攻略或棋盘</p>}</div>
    </fieldset>
    {choice && <section className="owner-placement-order">
      <h3>{recommendationGroups.find(item => item.id === choice.group)?.label} · 推荐顺序</h3>
      <label>摆放位置<select value={anchorIndex >= 0 ? peers[anchorIndex].teamId : ""} onChange={event => setBeforeId(event.target.value)}>
        {peers.map(slot => <option key={slot.teamId} value={slot.teamId}>放在「{slot.title}」前面</option>)}
        <option value="">组末</option>
      </select></label>
      <ol aria-label="摆放后组内顺序">{group.map((slot, index) => <li key={slot.teamId} data-selected={slot.teamId === teamId || undefined}>
        <span>{index + 1}</span><strong>{slot.title}</strong>
        {slot.teamId === teamId && <small>{existing ? currentIndex === landed ? "当前位置" : "移至此处" : "新加入"}</small>}
      </li>)}</ol>
      {displaced.length > 0 && <p className="owner-placement-impact">移出本版推荐：{displaced.map(slot => slot.title).join("、")}</p>}
      {!available && <p role="status">这个位置已被其他手动推荐占用，请换一个位置或先调整现有推荐。</p>}
    </section>}</div>
    <footer><button type="button" onClick={close}>取消</button><button className="owner-page-primary" disabled={!ready} type="submit">
      {existing ? "移动到第 " + position + " 位" : "加入推荐草稿"}
    </button></footer>
  </form>;
}
