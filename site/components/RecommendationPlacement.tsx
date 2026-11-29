"use client";

import { RecommendationSort, SortHandle } from "./RecommendationSort";
import { Check, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { homeRecommendationGroupLimit, recommendationGroups, recommendationTiers,
  type RecommendationGroup, type RecommendationStrengthTier } from "@/domain/guide-family-stats";
import { guideSearchKey } from "@/domain/guide-search";
import type { HomeFields } from "@/domain/owner-content";

export type RecommendationSlot = { sectionId: string; teamId: string; group: RecommendationGroup; title: string; tier?: RecommendationStrengthTier };
export type RecommendationChoice = RecommendationSlot & { boardTitle: string; image?: string; names: string[]; inheritedTiming?: string };
export type RecommendationRows = NonNullable<HomeFields["recommendations"]>;
export type ProjectPlacements = (rows: RecommendationRows) => RecommendationSlot[];

function insertBoard(rows: RecommendationRows, choice: RecommendationSlot, peers: RecommendationSlot[], position: number,
  choices: Pick<RecommendationSlot, "teamId" | "group">[]): RecommendationRows {
  const order = peers.map(row => row.teamId);
  order.splice(position - 1, 0, choice.teamId);
  const groups = new Map([...choices, ...peers].map(row => [row.teamId, row.group]));
  const limit = homeRecommendationGroupLimit(choice.group);
  const existing = rows.find(row => row.teamId === choice.teamId);
  const next = rows.flatMap(row => {
    if (row.teamId === choice.teamId) return [];
    const currentGroup = row.group ?? groups.get(row.teamId);
    if (currentGroup !== choice.group) return [row];
    // Regular groups pick one board per guide. Featured slots use the homepage's family deduplication.
    if (choice.group !== "featured" && row.sectionId === choice.sectionId && row.override && row.override !== "exclude") {
      return row.timing || row.tier ? [{ sectionId: row.sectionId, teamId: row.teamId, timing: row.timing, tier: row.tier }] : [];
    }
    if (row.position === undefined) return [row];
    const index = order.indexOf(row.teamId);
    return [{ ...row, position: index >= 0 && index < limit ? index + 1 : undefined }];
  });
  return [...next, { ...existing, sectionId: choice.sectionId, teamId: choice.teamId,
    group: choice.group === "featured" ? "featured" : undefined, tier: existing?.tier ?? choice.tier,
    override: existing?.override === "pin" ? "pin" : "include", position }];
}

export function reorderRecommendation(rows: RecommendationRows, slots: RecommendationSlot[], from: string, to: string,
  choices: Pick<RecommendationSlot, "teamId" | "group">[]) {
  const source = slots.find(slot => slot.teamId === from);
  if (!source || from === to) return rows;
  const group = slots.filter(slot => slot.group === source.group);
  const target = group.findIndex(slot => slot.teamId === to);
  if (target < 0) return rows;
  return insertBoard(rows, source, group.filter(slot => slot.teamId !== from), target + 1, [...choices, ...slots]);
}

export function RecommendationPlacement({ choices, rows, initialTeam, group: targetGroup, project, apply, close }: {
  choices: RecommendationChoice[]; rows: RecommendationRows; initialTeam?: string; group?: RecommendationGroup;
  project: ProjectPlacements; apply: (rows: RecommendationRows, teamId: string) => void; close: () => void;
}) {
  const [query, setQuery] = useState("");
  const [teamId, setTeamId] = useState(initialTeam ?? "");
  const [reordered, setReordered] = useState<RecommendationRows>();
  const [selectedTier, setSelectedTier] = useState<RecommendationStrengthTier | "">();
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
  const selected = matches.find(option => option.teamId === teamId);
  const savedRow = rows.find(row => row.teamId === teamId);
  const before = useMemo(() => project(rows), [project, rows]);
  const beforeSlot = before.find(slot => slot.teamId === teamId);
  const choice = useMemo(() => selected && {
    ...selected,
    group: targetGroup ?? savedRow?.group ?? beforeSlot?.group ?? selected.group,
  }, [selected, targetGroup, savedRow?.group, beforeSlot?.group]);
  const existing = beforeSlot?.group === choice?.group ? beforeSlot : undefined;
  const initialTier = savedRow?.tier ?? choice?.tier ?? "";
  const tierChanged = selectedTier !== undefined && selectedTier !== initialTier;
  const peers = useMemo(() => {
    if (!choice) return [];
    const inGroup = before.filter(slot => slot.group === choice.group && slot.teamId !== choice.teamId &&
      (choice.group === "featured" || slot.sectionId !== choice.sectionId));
    // Let the homepage decide which families fit before offering insertion points.
    const trial = insertBoard(rows, choice, inGroup, 1, [...choices, ...before]);
    return project(trial).filter(slot => slot.group === choice.group && slot.teamId !== choice.teamId);
  }, [before, choice, choices, project, rows]);
  const original = before.filter(slot => slot.group === choice?.group);
  const currentIndex = original.findIndex(slot => slot.teamId === teamId);
  const positioned = reordered ?? (choice && (existing ? rows : insertBoard(rows, choice, peers,
    Math.min(peers.length + 1, homeRecommendationGroupLimit(choice.group)), [...choices, ...before])));
  const draft = useMemo(() => {
    if (!choice || !positioned || selectedTier === undefined) return positioned;
    const prior = positioned.find(row => row.teamId === choice.teamId);
    const rating = { ...prior, sectionId: choice.sectionId, teamId: choice.teamId, tier: selectedTier || undefined };
    return prior ? positioned.map(row => row === prior ? rating : row) : [...positioned, rating];
  }, [choice, positioned, selectedTier]);
  const after = useMemo(() => draft ? project(draft) : [], [draft, project]);
  const group = after.filter(slot => slot.group === choice?.group);
  const landed = group.findIndex(slot => slot.teamId === choice?.teamId);
  const available = landed >= 0;
  const ready = available && (tierChanged || group.length !== original.length || group.some((slot, i) => slot.teamId !== original[i]?.teamId));
  const displaced = before.filter(slot => !after.some(other => other.teamId === slot.teamId));
  function select(id: string) {
    setTeamId(id);
    setReordered(undefined);
    setSelectedTier(undefined);
  }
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
      <h3>{recommendationGroups.find(item => item.id === choice.group)?.label} · 推荐顺序{group.length > 1 && available && <small>拖动排序</small>}</h3>
      <label className="owner-placement-tier">强度评级
        <select value={selectedTier ?? initialTier} onChange={event =>
          setSelectedTier(recommendationTiers.find(tier => tier === event.target.value) ?? "")}>
          <option value="">留空</option>
          {recommendationTiers.map(tier => <option key={tier} value={tier}>{tier}</option>)}
        </select>
      </label>
      <RecommendationSort as="ol" label="摆放后组内顺序" move={draft && available && group.length > 1
        ? (from, to) => setReordered(reorderRecommendation(draft, group, from, to, choices)) : undefined}>
        {group.map((slot, index) => <li key={slot.teamId} data-sort-id={slot.teamId} data-sort-title={slot.title} data-selected={slot.teamId === teamId || undefined}>
          {group.length > 1 && available && <SortHandle title={slot.title} />}
          <span>{index + 1}</span><strong>{slot.title}</strong>
          {slot.teamId === teamId && !existing && <small>新加入</small>}
        </li>)}
      </RecommendationSort>
      {displaced.length > 0 && <p className="owner-placement-impact">移出本版推荐：{displaced.map(slot => slot.title).join("、")}</p>}
      {!available && <p role="status">这个位置已被其他手动推荐占用，请先移出一套已推荐的阵容。</p>}
    </section>}</div>
    <footer><button type="button" onClick={close}>取消</button><button className="owner-page-primary" disabled={!ready} type="submit">
      {existing ? currentIndex === landed ? "应用顺序" : "移动到第 " + (landed + 1) + " 位" : "加入推荐草稿"}
    </button></footer>
  </form>;
}
