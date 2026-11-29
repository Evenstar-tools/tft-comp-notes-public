"use client";

import { RecommendationSort, SortHandle } from "./RecommendationSort";
import { RecommendationGuidePicker, type BoardChoice } from "./RecommendationGuidePicker";
import { useMemo, useState } from "react";
import { homeRecommendationGroupLimit, recommendationGroups, recommendationTiers,
  type RecommendationGroup, type RecommendationStrengthTier } from "@/domain/guide-family-stats";
import type { HomeFields } from "@/domain/owner-content";

export type RecommendationSlot = { sectionId: string; teamId: string; group: RecommendationGroup; title: string; tier?: RecommendationStrengthTier };
export type RecommendationChoice = RecommendationSlot & BoardChoice & { inheritedTiming?: string };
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

export function RecommendationPlacement({ choices, rows, initialTeam, project, apply, close }: {
  choices: RecommendationChoice[]; rows: RecommendationRows; initialTeam?: string;
  project: ProjectPlacements; apply: (rows: RecommendationRows, teamId: string) => void; close: () => void;
}) {
  const [teamId, setTeamId] = useState(initialTeam ?? "");
  const [reordered, setReordered] = useState<RecommendationRows>();
  const [selectedGroup, setSelectedGroup] = useState<"auto" | "featured">();
  const [selectedTier, setSelectedTier] = useState<RecommendationStrengthTier | "">();
  const selected = choices.find(option => option.teamId === teamId);
  const savedRow = rows.find(row => row.teamId === teamId);
  const before = useMemo(() => project(rows), [project, rows]);
  const beforeSlot = before.find(slot => slot.teamId === teamId);
  const placementGroup = selectedGroup ?? (teamId === initialTeam && (savedRow?.group ?? beforeSlot?.group) === "featured" ? "featured" : "auto");
  const choice = useMemo(() => selected && {
    ...selected, group: placementGroup === "featured" ? "featured" as const : selected.defaultGroup,
  }, [selected, placementGroup]);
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
    if (id === teamId) return;
    setTeamId(id);
    setSelectedGroup(undefined);
    setReordered(undefined);
    setSelectedTier(undefined);
  }
  return <form className="owner-placement" onSubmit={event => {
    event.preventDefault();
    if (ready && draft && choice) apply(draft, choice.teamId);
  }}>
    <div className="owner-placement-body">
      <RecommendationGuidePicker choices={choices} selected={selected} onSelect={option => select(option.teamId)} />
    {choice && <section className="owner-placement-order">
      <h3>{recommendationGroups.find(item => item.id === choice.group)?.label} · 推荐顺序{group.length > 1 && available && <small>拖动排序</small>}</h3>
      <label className="owner-placement-tier">推荐分组
        <select value={placementGroup} onChange={event => {
          setSelectedGroup(event.target.value === "featured" ? "featured" : "auto");
          setReordered(undefined);
        }}>
          <option value="auto">按打法 · {recommendationGroups.find(item => item.id === choice.defaultGroup)?.label}</option>
          <option value="featured">独立「推荐」栏位</option>
        </select>
      </label>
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
