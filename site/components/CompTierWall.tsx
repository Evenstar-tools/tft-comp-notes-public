"use client";

import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, GripVertical } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { overviewCostGroups, overviewGroups, overviewGuideHref, overviewMeanLabel, type CompOverview, type OverviewComp } from "@/domain/comp-overview";
import { tierConditionForBoard, type HomeFields } from "@/domain/owner-content";
import { placeOverviewComps, unrankedTierGroup, type TierPlacementGroup, type TierPlacements } from "@/domain/tier-placements";
import type { Item } from "@/domain/types";
import { CompOverviewDetailCard, CompOverviewTooltip, CompPortraits, useCompOverviewSelection } from "./CompOverviewDetails";
import { ItemIcon } from "./ItemIcon";
import { GuideFeatureBadges } from "./GuideFeatureBadges";
import { TrendBadge } from "./TrendBadge";
import { OwnerInlineEdit } from "./OwnerPageEditor";

type Drop = { group: TierPlacementGroup; index: number };
type Drag = { comp: OverviewComp; pointerId: number; startX: number; startY: number; x: number; y: number; moved: boolean; drop?: Drop };
const edgeScroll = 64;
const dragThreshold = 6;
const trapPreviewSize = 5;
const costViewNames = new Map([
  ["探戈爵士乐卡牌", "探戈卡牌"],
  ["五非主流派克男枪", "非主流男枪"],
  ["五真实伤害阿卡丽亚索", "真伤阿卡丽"],
  ["爵士乐天使史密奇", "爵士天使"],
  ["爵士派克兔牛", "爵士兔牛"],
  ["四主宰花式薇恩", "花式薇恩"],
  ["编舞师阿狸拉露恩", "拉露恩阿狸"],
  ["七海之歌扎克男枪", "七海男枪"],
  ["五摇滚恶魔薇恩", "五摇滚薇恩"],
  ["爵士乐摇滚恶魔薇恩", "爵士薇恩"],
  ["速八六舞者亚索永恩", "六舞亚索"],
  ["六舞者佛耶戈", "六舞佛耶戈"],
  ["四主宰德莱文卡莎", "主宰德莱文"],
  ["五天才玛尔扎哈·男爵", "蚂蚱大龙"],
  ["四花式卡莎德莱文双追", "花式德莱文"],
  ["编舞师德莱文佛耶戈", "编舞德莱文"],
  ["四大触打击乐德莱文", "大触德莱文"],
  ["非主流奇亚娜伊芙琳", "非主流奇亚娜"],
  ["救生员鳄鱼 · 扎克三追", "救生员鳄鱼"],
  ["四安可伊泽瑞尔", "四安可伊泽"],
  ["高能流行芬妮&炸弹", "高能炸弹"],
  ["K/DA毒舞莉莉娅", "毒舞莉莉娅"],
]);

// Index among the other comps of the hovered tier, in grid reading order.
function dropAt(x: number, y: number, dragged: string): Drop | undefined {
  const row = document.elementsFromPoint(x, y).map(node => node.closest<HTMLElement>("[data-drop-group]")).find(Boolean);
  const group = row?.dataset.dropGroup as TierPlacementGroup | undefined;
  if (!row || !group) return;
  const tiles = [...row.querySelectorAll<HTMLElement>("li[data-team-id]")].filter(tile => tile.dataset.teamId !== dragged);
  const index = tiles.filter(tile => {
    const box = tile.getBoundingClientRect();
    return box.bottom < y || (box.top <= y && box.left + box.width / 2 < x);
  }).length;
  return { group, index };
}

function useTierDrag(onMove?: (teamId: string, group: TierPlacementGroup, index: number) => void, onStart?: () => void, onTrap?: () => void) {
  const [drag, setDrag] = useState<Drag>();
  const current = useRef<Drag | undefined>(undefined);
  const frame = useRef(0);
  const update = (next?: Drag) => {
    // The pointer can also enter a folded tier while auto-scrolling at the viewport edge.
    if (next?.drop?.group === "trap" && current.current?.drop?.group !== "trap") onTrap?.();
    current.current = next;
    setDrag(next);
  };
  const draggingId = drag?.moved ? drag.comp.id : undefined;

  useEffect(() => {
    if (!draggingId) return;
    const cancel = (event: KeyboardEvent) => { if (event.key === "Escape") update(undefined); };
    // Keep scrolling while the pointer rests near the viewport edge so distant tiers stay reachable on phones.
    const scroll = () => {
      const state = current.current;
      if (!state) return;
      const step = state.y < edgeScroll ? -12 : state.y > innerHeight - edgeScroll ? 12 : 0;
      const before = scrollY;
      if (step) scrollBy(0, step);
      if (scrollY !== before) update({ ...state, drop: dropAt(state.x, state.y, state.comp.teamId) });
      frame.current = requestAnimationFrame(scroll);
    };
    frame.current = requestAnimationFrame(scroll);
    addEventListener("keydown", cancel);
    return () => { cancelAnimationFrame(frame.current); removeEventListener("keydown", cancel); };
  }, [draggingId]);

  // Only the pointer that pressed this grip drives the drag; a second finger or a lost capture never moves the comp.
  const own = (comp: OverviewComp, pointerId: number) => {
    const state = current.current;
    return state?.comp.id === comp.id && state.pointerId === pointerId ? state : undefined;
  };
  return {
    drag: drag?.moved ? drag : undefined,
    handle: (comp: OverviewComp) => onMove && {
      onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => {
        if (event.button !== 0 || current.current) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        const { clientX: x, clientY: y } = event;
        update({ comp, pointerId: event.pointerId, startX: x, startY: y, x, y, moved: false });
      },
      onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => {
        const state = own(comp, event.pointerId);
        if (!state) return;
        const { clientX: x, clientY: y } = event;
        const moved = state.moved || Math.hypot(x - state.startX, y - state.startY) >= dragThreshold;
        if (moved && !state.moved) onStart?.();
        update({ ...state, x, y, moved, drop: moved ? dropAt(x, y, comp.teamId) : undefined });
      },
      onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => {
        const state = own(comp, event.pointerId);
        if (!state) return;
        update(undefined);
        const drop = state.moved && dropAt(event.clientX, event.clientY, comp.teamId);
        if (drop) onMove(comp.teamId, drop.group, drop.index);
      },
      onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => { if (own(comp, event.pointerId)) update(undefined); },
      onLostPointerCapture: (event: ReactPointerEvent<HTMLButtonElement>) => { if (own(comp, event.pointerId)) update(undefined); },
    },
  };
}

export function CompTierWall({ model, from, conditions, items, cohortLabel, onEditCondition, placements, editing = false, onMove }: {
  model?: CompOverview; from: string; conditions?: HomeFields["tierConditions"]; items: Item[]; onEditCondition?: (teamId: string) => void;
  cohortLabel?: string; placements?: TierPlacements;
  /** Owner edit mode: shows the unranked column and the drag grips. */
  editing?: boolean;
  /** Lets tiles be dragged between tiers; left out while a save is running so the grips stay visible but inactive. */
  onMove?: (teamId: string, group: TierPlacementGroup, index: number) => void;
}) {
  const selection = useCompOverviewSelection(true);
  const [trapsOpen, setTrapsOpen] = useState(false);
  const { drag, handle } = useTierDrag(onMove, selection.reset, () => setTrapsOpen(true));
  const placed = useMemo(() => model && placeOverviewComps(model.comps, model.unranked, placements), [model, placements]);
  const lines = model?.tierLines;
  const params = useSearchParams();
  const byCost = !editing && params.get("layout") === "cost";
  const groups = byCost ? overviewCostGroups(placed?.comps ?? []) :
    (editing ? [...overviewGroups, unrankedTierGroup] : overviewGroups).map(group => ({
      ...group, tier: group.id,
      comps: group.id === unrankedTierGroup.id ? placed?.unranked ?? [] : placed?.comps.filter(comp => comp.tier === group.id) ?? [],
    }));
  const conditionFor = (teamId: string) => tierConditionForBoard(teamId, conditions);
  const drop = drag?.drop;
  const returnUrl = new URL(from, "https://tft.local");
  if (byCost) returnUrl.searchParams.set("layout", "cost");
  const guideHref = (comp: OverviewComp) => overviewGuideHref(comp.guide, returnUrl.pathname + returnUrl.search + returnUrl.hash);
  function changeLayout(cost: boolean) {
    if (cost === byCost) return;
    selection.reset();
    const url = new URL(window.location.href);
    if (cost) url.searchParams.set("layout", "cost");
    else url.searchParams.delete("layout");
    window.history.replaceState(null, "", url);
  }
  return <section className="comp-overview comp-tier-wall" aria-labelledby="comp-tier-wall-title"
    data-tier-boards={model&&[...model.comps,...model.unranked??[]].map(c=>[c.teamId,c.placementId??c.teamId,c.tier].join(":")).join(",")}
    data-layout={byCost ? "cost" : undefined} data-dragging={drag ? true : undefined}>
    <header className="comp-overview-header">
      <h2 id="comp-tier-wall-title">梯队速览</h2>
      {placed?.comps.length ? <p>{cohortLabel && cohortLabel + " · "}{placed.comps.length} 套阵容
        {byCost && " · 按均名排序"}
        {!byCost && lines && <> · <span className="comp-tier-lines" title={lines.fallback ? "常规体系少于 8 套，使用固定分档线" : "按本批常规体系分布计算"}>
          <span>T0 ≤ {lines.t0.toFixed(2)}（登顶率 ≥ {new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2 }).format(lines.winRate)}）</span>
          {" · "}<span>T1 ≤ {lines.t1.toFixed(2)}</span>{" · "}<span>陷阱 ≥ {lines.trap.toFixed(2)}</span>
        </span></>}
      </p> : cohortLabel && <p className="home-patch-sample">{cohortLabel}</p>}
      {!editing && !!placed?.comps.length && <div className="segmented comp-tier-layout" role="group" aria-label="阵容分组方式">
        <button type="button" aria-pressed={!byCost} onClick={() => changeLayout(false)}>按梯队</button>
        <button type="button" aria-pressed={byCost} onClick={() => changeLayout(true)}>按费用</button>
      </div>}
    </header>
    {placed && (placed.comps.length || editing) ? groups.map(group => {
      const tier = "tier" in group ? group.tier : undefined;
      const cost = "cost" in group ? group.cost : undefined;
      const unranked = tier === unrankedTierGroup.id;
      const foldable = tier === "trap" && group.comps.length > trapPreviewSize;
      const folded = foldable && !trapsOpen;
      // Keep the full placement order for editing. Preview the worst means in that same order.
      const preview = folded ? [...group.comps].sort((a, b) => b.mean - a.mean).slice(0, trapPreviewSize) : [];
      const comps = folded ? group.comps.filter(comp => preview.includes(comp)) : group.comps;
      const selected = comps.find(comp => comp.id === selection.selected?.id);
      const target = drop?.group === tier ? drop : undefined;
      const others = drag ? comps.filter(comp => comp.teamId !== drag.comp.teamId) : comps;
      const headingId = "comp-tier-" + group.id;
      return <section key={group.id} className="comp-tier-row" data-tier={tier} data-core-cost={cost} aria-labelledby={headingId}
        style={cost ? { "--comp-cost-color": "var(--cost-" + cost + ", var(--muted))" } as CSSProperties : undefined}
        data-drop-group={editing ? tier : undefined} data-drop-target={target ? true : undefined}>
        <h3 id={headingId}>
          <strong>{foldable ? (
            <button className="comp-tier-more" type="button" aria-expanded={trapsOpen} aria-controls={headingId + "-list"}
              onClick={() => { selection.reset(); setTrapsOpen(!trapsOpen); }}>
              {group.label}<ChevronDown size={18} strokeWidth={2.5} aria-hidden="true" />
            </button>
          ) : group.label}</strong>
          {"description" in group && group.description && <span>{group.description}</span>}
        </h3>
        <div className="comp-tier-comps">
          <ul id={headingId + "-list"}>{comps.map(comp => {
            const condition = conditionFor(comp.teamId);
            const label = condition.label.trim();
            const item = condition.itemId ? items.find(item => item.id === condition.itemId) : undefined;
            const dragging = drag?.comp.id === comp.id;
            const at = others.indexOf(comp);
            // Unranked keeps its fixed order, so a drop there marks the whole column instead of a slot.
            const insert = !target || unranked || dragging ? undefined
              : at === target.index ? "before" : at === others.length - 1 && target.index >= others.length ? "after" : undefined;
            const grip = editing && (handle(comp) ?? { disabled: true });
            const showMeanBelow = !byCost && !comp.noSample;
            return <li key={comp.id} className="comp-tier-tile" data-can-edit={!!onEditCondition || undefined} data-team-id={comp.teamId} data-preview-rank={folded ? preview.indexOf(comp) + 1 : undefined}
              data-dragging={dragging || undefined} data-insert={insert}>
              <a href={guideHref(comp)} data-selected={selected?.id === comp.id || undefined}
                data-core-sample={comp.coreWindow ? true : undefined} {...selection.events(comp, label)}>
                <span className="comp-tier-portrait">
                  <CompPortraits comp={comp} byCost={byCost} />
                  {byCost && !comp.noSample && <span className="comp-tier-cost-mean" aria-hidden>{overviewMeanLabel(comp)}</span>}
                  {label && <span className="comp-tier-condition" data-item={item?.id} aria-hidden>
                    {item ? <ItemIcon key={item.id} item={item} size={22} /> : label}
                  </span>}
                </span>
                <span className="comp-tier-name">{byCost ? costViewNames.get(comp.name) ?? comp.name : comp.name}</span>
                {(showMeanBelow || !!comp.features?.length || !!comp.rise) && <span className="comp-tier-metrics">
                  {showMeanBelow && <span className="comp-tier-mean">{overviewMeanLabel(comp)}</span>}
                  {comp.rise && <TrendBadge rise={comp.rise} />}
                  <GuideFeatureBadges features={comp.features} tooltip={false} />
                </span>}
              </a>
              {(onEditCondition || grip) && <div className="comp-tier-edit">
                {grip && <button type="button" className="owner-page-pencil comp-tier-handle" aria-label={"拖动调整" + comp.name + "的梯队"}
                  title="拖到其他梯队或位置；按回车改梯队" {...grip}
                  onClick={event => { if (event.detail === 0) onEditCondition?.(comp.teamId); }}>
                  <GripVertical size={15} aria-hidden />
                </button>}
                {onEditCondition && <OwnerInlineEdit label={"编辑" + comp.name + "的条件"} onClick={() => onEditCondition(comp.teamId)} />}
              </div>}
            </li>;
          })}</ul>
          {!comps.length && <p>{unranked ? "所有阵容都已上榜" : editing ? "拖入阵容" : "暂无符合条件的体系"}</p>}
          {selected && <CompOverviewDetailCard comp={selected} href={guideHref(selected)}
            id={selection.id} close={selection.close} tierWall condition={conditionFor(selected.teamId).label.trim()} />}
        </div>
      </section>;
    }) : <p className="comp-overview-empty">当前版本暂无可比体系样本。</p>}
    {selection.active && !selection.selected && !drag && <CompOverviewTooltip active={selection.active} id={selection.id} tierWall
      condition={conditionFor(selection.active.comp.teamId).label.trim()} />}
    {drag && createPortal(<div className="comp-tier-ghost" data-tier={drop?.group ?? drag.comp.tier} aria-hidden
      style={{ left: drag.x, top: drag.y }}>
      <CompPortraits comp={drag.comp} primaryOnly /><span>{drag.comp.name}</span>
    </div>, document.body)}
  </section>;
}
