"use client";

import { RecommendationSort, SortHandle } from "./RecommendationSort";
import { RecommendationBoardPicker, type BoardChoice } from "./RecommendationBoardPicker";
import { useMemo, useState } from "react";
import { homeRecommendationGroupLimit, recommendationGroups, type RecommendationGroup } from "@/domain/guide-family-stats";
import type { HomeFields } from "@/domain/owner-content";

export type RecommendationSlot = { sectionId: string; teamId: string; group: RecommendationGroup; title: string };
export type RecommendationChoice = RecommendationSlot & BoardChoice & { inheritedTiming?: string };
export type RecommendationRows = NonNullable<HomeFields["recommendations"]>;
export type ProjectPlacements = (rows: RecommendationRows) => RecommendationSlot[];

function insertBoard(rows: RecommendationRows, choice: RecommendationSlot, peers: RecommendationSlot[], position: number,
  choices: Pick<RecommendationSlot, "teamId" | "group">[]): RecommendationRows {
  const order = peers.map(row => row.teamId);
  order.splice(position - 1, 0, choice.teamId);
  const existing = rows.find(row => row.teamId === choice.teamId);
  const next = rows.flatMap(row => {
    if (row.teamId === choice.teamId) return [];
    // A guide has one seat per group. Keep a sibling board's copy and remove its competing manual seat.
    if (row.sectionId === choice.sectionId && row.override && row.override !== "exclude" &&
        (row.group ?? choices.find(other => other.teamId === row.teamId)?.group) === choice.group) {
      const { group, override, position, ...settings } = row;
      return settings.timing || settings.tier ? [settings] : [];
    }
    const index = order.indexOf(row.teamId);
    return [row.position !== undefined && index >= 0
      ? { ...row, position: Math.min(index + 1, homeRecommendationGroupLimit(choice.group)) } : row];
  });
  return [...next, { ...existing, sectionId: choice.sectionId, teamId: choice.teamId,
    override: existing?.override === "pin" ? "pin" : "include", ...(choice.group === "featured" && { group: "featured" as const }), position }];
}

export function reorderRecommendation(rows: RecommendationRows, slots: RecommendationSlot[], from: string, to: string,
  choices: Pick<RecommendationSlot, "teamId" | "group">[]) {
  const source = slots.find(slot => slot.teamId === from);
  if (!source || from === to) return rows;
  const group = slots.filter(slot => slot.group === source.group);
  const target = group.findIndex(slot => slot.teamId === to);
  if (target < 0) return rows;
  return insertBoard(rows, source, group.filter(slot => slot.teamId !== from), target + 1, choices);
}

export function RecommendationPlacement({ choices, rows, initialTeam, project, apply, close }: {
  choices: RecommendationChoice[]; rows: RecommendationRows; initialTeam?: string;
  project: ProjectPlacements; apply: (rows: RecommendationRows, teamId: string) => void; close: () => void;
}) {
  const [teamId, setTeamId] = useState(initialTeam ?? "");
  const [reordered, setReordered] = useState<RecommendationRows>();
  const choice = choices.find(option => option.teamId === teamId);
  const before = useMemo(() => project(rows), [project, rows]);
  const existing = before.find(slot => slot.teamId === choice?.teamId);
  const peers = useMemo(() => {
    if (!choice) return [];
    const siblings = before.filter(slot => slot.group === choice.group && slot.sectionId !== choice.sectionId);
    // Let the homepage decide which families fit before offering insertion points.
    const trial = insertBoard(rows, choice, siblings, 1, choices);
    return project(trial).filter(slot => slot.group === choice.group && slot.teamId !== choice.teamId);
  }, [before, choice, choices, project, rows]);
  const original = before.filter(slot => slot.group === choice?.group);
  const currentIndex = original.findIndex(slot => slot.teamId === teamId);
  const draft = reordered ?? (choice && (existing ? rows : insertBoard(rows, choice, peers,
    Math.min(peers.length + 1, homeRecommendationGroupLimit(choice.group)), choices)));
  const after = useMemo(() => draft ? project(draft) : [], [draft, project]);
  const group = after.filter(slot => slot.group === choice?.group);
  const landed = group.findIndex(slot => slot.teamId === choice?.teamId);
  const available = landed >= 0;
  const ready = available && (group.length !== original.length || group.some((slot, i) => slot.teamId !== original[i]?.teamId));
  const displaced = before.filter(slot => !after.some(other => other.teamId === slot.teamId));
  function select(id: string) { setTeamId(id); setReordered(undefined); }
  return <form className="owner-placement" onSubmit={event => {
    event.preventDefault();
    if (ready && draft && choice) apply(draft, choice.teamId);
  }}>
    <div className="owner-placement-body">
    <RecommendationBoardPicker choices={choices} selected={choice} onSelect={option => select(option.teamId)} />
    {choice && <section className="owner-placement-order">
      <h3>{recommendationGroups.find(item => item.id === choice.group)?.label} · 推荐顺序{group.length > 1 && available && <small>拖动排序</small>}</h3>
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
