"use client";

import { RecommendationSort, SortHandle } from "./RecommendationSort";
import { RecommendationGuidePicker, type BoardChoice } from "./RecommendationGuidePicker";
import { useMemo, useRef, useState } from "react";
import { homeRecommendationGroupLimit, recommendationGroupAllowsGuide, recommendationGroups, recommendationTiers,
  type RecommendationGroup, type RecommendationStrengthTier } from "@/domain/guide-family-stats";
import { setHomeRecommendationTier, type HomeFields } from "@/domain/owner-content";

export type RecommendationSlot = { sectionId: string; teamId: string; group: RecommendationGroup; title: string; tier?: RecommendationStrengthTier };
export type RecommendationChoice = RecommendationSlot & BoardChoice & {
  inheritedTiming?: string; inheritedUpgrade?: string;
  // Display-only. A move or a group change must never turn a live grade into an owner's override.
  automaticTier?: RecommendationStrengthTier;
};
export type RecommendationRows = NonNullable<HomeFields["recommendations"]>;
export type ProjectPlacements = (rows: RecommendationRows) => RecommendationSlot[];

function insertBoard(rows: RecommendationRows, choice: RecommendationSlot, peers: RecommendationSlot[], position: number,
  choices: Pick<RecommendationSlot, "teamId" | "group">[], groupOverride?: RecommendationGroup): RecommendationRows {
  const order = peers.map(row => row.teamId);
  order.splice(position - 1, 0, choice.teamId);
  const groups = new Map([...choices, ...peers].map(row => [row.teamId, row.group]));
  const limit = choice.group === "featured" ? homeRecommendationGroupLimit("featured") : order.length;
  const existing = rows.find(row => row.teamId === choice.teamId);
  const next = rows.flatMap(row => {
    if (row.teamId === choice.teamId) return [];
    const currentGroup = row.group ?? groups.get(row.teamId);
    if (currentGroup !== choice.group) return [row];
    // Regular groups pick one board per guide. Featured slots use the homepage's family deduplication.
    if (choice.group !== "featured" && row.sectionId === choice.sectionId && row.override && row.override !== "exclude") {
      const { override, group, position, ...copy } = row;
      return copy.timing !== undefined || copy.upgrade !== undefined || copy.tier ? [copy] : [];
    }
    if (row.position === undefined) return [row];
    const index = order.indexOf(row.teamId);
    return [{ ...row, position: index >= 0 && index < limit ? index + 1 : undefined }];
  });
  return [...next, { ...existing, sectionId: choice.sectionId, teamId: choice.teamId,
    group: groupOverride, tier: existing?.tier ?? choice.tier,
    override: existing?.override === "pin" ? "pin" : "include", position }];
}

export function reorderRecommendation(rows: RecommendationRows, slots: RecommendationSlot[], from: string, to: string | undefined,
  choices: Pick<RecommendationSlot, "teamId" | "group">[], targetGroup?: RecommendationGroup, after = false) {
  const source = slots.find(slot => slot.teamId === from);
  if (!source || from === to) return rows;
  const group = targetGroup ?? source.group;
  const sameGroup = group === source.group;
  const destination = slots.filter(slot => slot.group === group);
  const target = to === undefined ? destination.length : destination.findIndex(slot => slot.teamId === to);
  if (target < 0) return rows;
  const originalPeers = slots.filter(slot => slot.group === source.group && slot.teamId !== from);
  const sourcePositions = new Map(originalPeers.map((slot, index) => [slot.teamId, index + 1]));
  const compacted = sameGroup ? rows : rows.map(row =>
    row.position !== undefined && sourcePositions.has(row.teamId) ? { ...row, position: sourcePositions.get(row.teamId) } : row);
  const peers = destination.filter(slot => slot.teamId !== from);
  const limit = group === "featured" ? homeRecommendationGroupLimit(group) : peers.length + 1;
  const slot = Math.min(limit, target + 1 + Number(!sameGroup && after));
  const previous = rows.find(row => row.teamId === from);
  const explicitGroup = !sameGroup || group === "featured" ? group : previous?.group;
  return insertBoard(compacted, { ...source, group }, peers, slot, [...choices, ...slots], explicitGroup);
}

// A recommendation and the owner's opening/leveling copy share one row.
// Removing or resetting only the placement must also preserve deliberately empty text.
export function changeRecommendationVisibility(rows: RecommendationRows, board: Pick<RecommendationChoice, "sectionId" | "teamId">,
  action: "exclude" | "auto"): RecommendationRows {
  const { sectionId, teamId } = board;
  const current = rows.find(row => row.sectionId === sectionId && row.teamId === teamId);
  if (!current) return action === "exclude" ? [...rows, { sectionId, teamId, override: "exclude" }] : rows;
  return rows.flatMap(row => {
    if (row !== current) return [row];
    const copy = { ...row };
    delete copy.position;
    if (action === "exclude") return [{ ...copy, override: "exclude" as const }];
    delete copy.override;
    delete copy.group;
    delete copy.tier;
    return copy.timing !== undefined || copy.upgrade !== undefined ? [copy] : [];
  });
}

export function RecommendationPlacement({ choices, rows, initialTeam, initialGroup, project, apply, close, manage = false }: {
  choices: RecommendationChoice[]; rows: RecommendationRows; initialTeam?: string; initialGroup?: "featured"; manage?: boolean;
  project: ProjectPlacements; apply: (rows: RecommendationRows, teamId: string) => void; close: () => void;
}) {
  const [teamId, setTeamId] = useState(initialTeam ?? "");
  const [switching, setSwitching] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const [reordered, setReordered] = useState<RecommendationRows>();
  const [selectedGroup, setSelectedGroup] = useState<"auto" | RecommendationGroup | undefined>(initialGroup);
  const [selectedTier, setSelectedTier] = useState<RecommendationStrengthTier | "">();
  const selected = choices.find(option => option.teamId === teamId);
  const choosing = manage && (!selected || switching);
  const savedRow = rows.find(row => row.teamId === teamId);
  const before = useMemo(() => project(rows), [project, rows]);
  const beforeSlot = before.find(slot => slot.teamId === teamId);
  const preservedGroup = manage
    ? savedRow?.group ?? (beforeSlot && beforeSlot.group !== selected?.defaultGroup ? beforeSlot.group : undefined)
    : teamId === initialTeam ? savedRow?.group : undefined;
  const placementGroup = selectedGroup ?? preservedGroup ?? "auto";
  const groupOverride = placementGroup === "auto" ? undefined : placementGroup;
  const choice = useMemo(() => selected && {
    ...selected, group: groupOverride ?? selected.defaultGroup,
  }, [selected, groupOverride]);
  const existing = beforeSlot?.group === choice?.group ? beforeSlot : undefined;
  const initialTier = savedRow?.tier ?? choice?.tier ?? "";
  const automaticLabel = choice?.automaticTier ? `自动（${choice.automaticTier}）` : "自动";
  const tierChanged = selectedTier !== undefined && selectedTier !== initialTier;
  const peers = useMemo(() => {
    if (!choice || (existing && !selectedGroup)) return [];
    const inGroup = before.filter(slot => slot.group === choice.group && slot.teamId !== choice.teamId &&
      (choice.group === "featured" || slot.sectionId !== choice.sectionId));
    // Let the homepage decide which families fit before offering insertion points.
    const trial = insertBoard(rows, choice, inGroup, 1, [...choices, ...before], groupOverride);
    return project(trial).filter(slot => slot.group === choice.group && slot.teamId !== choice.teamId);
  }, [before, choice, choices, existing, groupOverride, project, rows, selectedGroup]);
  const original = before.filter(slot => slot.group === choice?.group);
  const currentIndex = original.findIndex(slot => slot.teamId === teamId);
  const groupChanged = Boolean(selectedGroup && groupOverride !== (manage ? preservedGroup : savedRow?.group));
  const positioned = reordered ?? (choice && (existing && !groupChanged ? rows : insertBoard(rows, choice, peers,
    existing ? currentIndex + 1 : choice.group === "featured"
      ? Math.min(peers.length + 1, homeRecommendationGroupLimit("featured")) : peers.length + 1,
    [...choices, ...before], groupOverride)));
  const draft = useMemo(() => {
    if (!choice || !positioned || selectedTier === undefined) return positioned;
    return setHomeRecommendationTier(positioned, { sectionId: choice.sectionId, teamId: choice.teamId },
      selectedTier || undefined, !!existing);
  }, [choice, existing, positioned, selectedTier]);
  const after = useMemo(() => draft === rows ? before : draft ? project(draft) : [], [before, draft, project, rows]);
  const group = after.filter(slot => slot.group === choice?.group);
  const landed = group.findIndex(slot => slot.teamId === choice?.teamId);
  const available = landed >= 0;
  const ready = available && (tierChanged || groupChanged || group.length !== original.length || group.some((slot, i) => slot.teamId !== original[i]?.teamId));
  const displaced = before.filter(slot => !after.some(other => other.teamId === slot.teamId));
  const notice = <>
    {displaced.length > 0 && <p className="owner-placement-impact">移出本版推荐：{displaced.map(slot => slot.title).join("、")}</p>}
    {!available && <p role="status">这个位置已被其他手动推荐占用，请先移出一套已推荐的阵容。</p>}
  </>;
  const canReset = savedRow && (savedRow.override || savedRow.group || savedRow.position !== undefined || savedRow.tier);
  const move = draft && available && group.length > 1
    ? (from: string, to?: string) => setReordered(reorderRecommendation(draft, group, from, to, choices)) : undefined;
  function showSearch(open: boolean) {
    setSwitching(open);
    requestAnimationFrame(() => {
      const pane = body.current;
      if (!pane) return;
      pane.scrollTop = 0;
      pane.querySelector<HTMLElement>(open ? 'input[type="search"]' : ".owner-placement-switch")?.focus({ preventScroll: true });
    });
  }
  function select(id: string) {
    if (manage) showSearch(false);
    if (id === teamId) return;
    setTeamId(id);
    setSelectedGroup(initialGroup);
    setReordered(undefined);
    setSelectedTier(undefined);
  }
  return <form className="owner-placement" onKeyDown={event => {
    if (switching && event.key === "Escape" && !event.nativeEvent.isComposing) {
      if (event.target instanceof HTMLInputElement && event.target.value) return;
      event.preventDefault();
      showSearch(false);
    }
  }} onSubmit={event => {
    event.preventDefault();
    if (!choosing && ready && draft && choice) apply(draft, choice.teamId);
  }}>
    <div className="owner-placement-body" ref={body}>
      {manage && selected && <div className="owner-placement-current">
        <div aria-live="polite"><strong>{beforeSlot?.title ?? selected.title}</strong>
          {selected.boardTitle && selected.boardTitle !== (beforeSlot?.title ?? selected.title) && <small>{selected.boardTitle}</small>}
        </div>
        <button type="button" className="owner-placement-switch" onClick={() => showSearch(!switching)}>
          {switching ? "返回调整" : "切换阵容"}
        </button>
      </div>}
      {switching && ready && <p className="owner-placement-impact">选其他阵容将放弃本次未应用的调整。</p>}
      {(!manage || choosing) && <RecommendationGuidePicker choices={choices} selected={selected} manage={manage}
        original={manage && initialTeam ? choices.find(option => option.teamId === initialTeam) : undefined}
        onSelect={option => select(option.teamId)} />}
      {!choosing && choice && <section className="owner-placement-order">
        {!manage && <h3>{recommendationGroups.find(item => item.id === choice.group)?.label} · 推荐顺序{move && <small>拖动排序</small>}</h3>}
        <div className="owner-placement-fields">
          <label className="owner-placement-tier">推荐分组
            <select value={placementGroup} onChange={event => {
              setSelectedGroup(recommendationGroups.find(group => group.id === event.target.value)?.id ?? "auto");
              setReordered(undefined);
            }}>
              <option value="auto">按打法 · {recommendationGroups.find(item => item.id === choice.defaultGroup)?.label}</option>
              {recommendationGroups.filter(group => recommendationGroupAllowsGuide(group.id, choice.defaultGroup === "heroAugment"))
                .map(group => <option key={group.id} value={group.id}>{group.id === "featured" ? "独立「推荐」栏位" : group.label}</option>)}
            </select>
          </label>
          {manage && <label className="owner-placement-tier">组内位置
            <select value={available ? landed + 1 : ""} disabled={!move} onChange={event => {
              const target = group[Number(event.target.value) - 1];
              if (target) move?.(teamId, target.teamId);
            }}>
              {!available && <option value="">未排入</option>}
              {group.map((slot, index) => <option key={slot.teamId} value={index + 1}>第 {index + 1} 位</option>)}
            </select>
          </label>}
          <label className="owner-placement-tier">强度评级
            <select value={selectedTier ?? initialTier} onChange={event =>
              setSelectedTier(recommendationTiers.find(tier => tier === event.target.value) ?? "")}>
              <option value="">{manage ? automaticLabel : "留空"}</option>
              {recommendationTiers.map(tier => <option key={tier} value={tier}>{tier}</option>)}
            </select>
          </label>
        </div>
        {manage && <h3>组内顺序{move && <small>拖动排序</small>}</h3>}
        {manage && notice}
        <RecommendationSort as="ol" label="摆放后组内顺序" move={move}>
          {group.map((slot, index) => <li key={slot.teamId} data-sort-id={slot.teamId} data-sort-title={slot.title} data-selected={slot.teamId === teamId || undefined}>
            {move && <SortHandle title={slot.title} />}
            <span>{index + 1}</span><strong>{slot.title}</strong>
            {slot.teamId === teamId && (manage ? <small>{beforeSlot ? "当前" : "新加入"}</small> : !existing && <small>新加入</small>)}
          </li>)}
        </RecommendationSort>
        {!manage && notice}
      </section>}
    </div>
    {!choosing && <footer>
      {manage && choice && (beforeSlot || canReset) && <div className="owner-placement-actions">
        {beforeSlot && <button type="button" className="owner-placement-remove" aria-label="移出本版推荐"
          onClick={() => apply(changeRecommendationVisibility(rows, choice, "exclude"), teamId)}>移出推荐</button>}
        {canReset && <button type="button" aria-label="恢复自动推荐"
          onClick={() => apply(changeRecommendationVisibility(rows, choice, "auto"), teamId)}>恢复自动</button>}
      </div>}
      <button type="button" onClick={close}>取消</button>
      <button className="owner-page-primary" disabled={!ready} type="submit">
        {manage ? beforeSlot ? "应用调整" : "加入推荐草稿" :
          existing ? currentIndex === landed ? "应用顺序" : "移动到第 " + (landed + 1) + " 位" : "加入推荐草稿"}
      </button>
    </footer>}
  </form>;
}
