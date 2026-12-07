"use client";

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { compTiers, overviewGroups, overviewHeroGroup, overviewAppearanceAxis, overviewGuideHref, overviewMedian, placeOverviewBubbles, placeOverviewLabels, type CompOverview, type OverviewGroup } from "@/domain/comp-overview";
import { CompOverviewDetailCard, CompOverviewTooltip, CompPortraits, useCompOverviewSelection } from "./CompOverviewDetails";

type BubbleFilter = OverviewGroup | "all";
const filters = [{ id: "all", label: "常规总览" }, ...overviewGroups] as const;
const quadrants = ["冷门高上限", "热门强势", "冷门低上限", "热门但登顶难"];
const winRateTicks = [0, 0.25, 0.5, 0.75, 1];
const bubbleRadius = (topFourRate: number, compact: boolean) => compact ? 10 + 9 * topFourRate : 15 + 13 * topFourRate;

export function CompBubbleChart({ model, from }: { model?: CompOverview; from: string }) {
  const [filter, setFilter] = useState<BubbleFilter>("all");
  const heroView = filter === overviewHeroGroup.id;
  const comps = useMemo(() => model?.comps.filter(comp => (comp.tier === overviewHeroGroup.id) === heroView) ?? [],
    [model, heroView]);
  const cores = comps.filter(comp => comp.coreWindow).length;
  const plotted = comps.length - cores;
  const sampleLabel = heroView ? " 套英雄强化" : " 套体系";
  return <section className="comp-overview comp-bubble-chart" aria-labelledby="comp-bubble-title">
    <header className="comp-overview-header">
      <h2 id="comp-bubble-title">四象限强度</h2>
      {model && comps.length > 0 && <p>{cores
        ? [plotted ? plotted + sampleLabel : undefined, cores + " 套核心样本"].filter(Boolean).join(" · ")
        : `近 ${model.days} 天 · ${plotted}${sampleLabel}`}</p>}
    </header>
    {model?.comps.length ? <CompBubblePlot comps={comps} filter={filter} onFilter={setFilter} from={from} /> :
      <p className="comp-overview-empty">当前版本暂无可比体系样本。</p>}
  </section>;
}

function CompBubblePlot({ comps, filter, onFilter, from }: {
  comps: CompOverview["comps"]; filter: BubbleFilter; onFilter: (filter: BubbleFilter) => void; from: string;
}) {
  const selection = useCompOverviewSelection();
  const plane = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  const plotted = useMemo(() => comps.flatMap(comp => comp.appearances === null ? [] :
    [{ ...comp, appearances: comp.appearances }]), [comps]);
  const hasPlot = plotted.length > 0;
  useLayoutEffect(() => {
    const plot = plane.current;
    if (!plot) return;
    const resize = () => setSize({ width: plot.clientWidth, height: plot.clientHeight });
    const observer = new ResizeObserver(resize);
    resize();
    observer.observe(plot);
    return () => observer.disconnect();
  }, [hasPlot]);

  const visible = comps.filter(comp => filter === "all" || comp.tier === filter);
  const visiblePlot = plotted.filter(comp => filter === "all" || comp.tier === filter);
  const visibleCores = visible.filter(comp => comp.appearances === null);
  const selected = visible.find(comp => comp.id === selection.selected?.id);
  const active = selection.active;
  const { max: maxX, ticks: appearanceTicks } = overviewAppearanceAxis(Math.max(...plotted.map(comp => comp.appearances)));
  const maxY = Math.ceil(Math.max(0.05, ...plotted.map(comp => comp.winRate)) * 20) / 20;
  const medianX = overviewMedian(plotted.map(comp => comp.appearances));
  const medianY = overviewMedian(plotted.map(comp => comp.winRate));
  const inset = 24;
  const x = (value: number) => inset + value / maxX * (width - 2 * inset);
  const y = (value: number) => height - inset - value / maxY * (height - 2 * inset);
  const layout = useMemo(() => {
    if (width < 2 * inset || height < 2 * inset) return new Map<string, ReturnType<typeof placeOverviewBubbles>[number]>();
    const compact = width < 600;
    const points = plotted.map(comp => ({
      id: comp.id,
      x: inset + comp.appearances / maxX * (width - 2 * inset),
      y: height - inset - comp.winRate / maxY * (height - 2 * inset),
      radius: bubbleRadius(comp.topFourRate, compact),
    }));
    // On narrow plots, place the crowded low-appearance edge before points with room to move right.
    if (compact) points.sort((a, b) => a.x - b.x);
    const placed = placeOverviewBubbles(points, width, height, compact ? 88 : 76);
    return new Map(placed.map(point => [point.id, point]));
  }, [plotted, width, height, maxX, maxY]);

  const labels = width >= 620 ? placeOverviewLabels(visiblePlot.flatMap(comp => {
    const point = layout.get(comp.id);
    return point ? [{ ...point, name: comp.name, tier: comp.tier, appearances: comp.appearances }] : [];
  }), width, height) : [];

  return <>
    <div className="comp-bubble-filters chip-group" role="group" aria-label="按梯队筛选气泡">
      {filters.map(tier => <button key={tier.id} type="button" className="chip" data-tier={tier.id}
        aria-pressed={filter === tier.id} onClick={() => { onFilter(tier.id); selection.reset(); }}>
        {tier.id !== "all" && <i aria-hidden="true" />}{tier.label}
      </button>)}
    </div>
    {hasPlot && <div className="comp-bubble-frame" aria-label="局均出场与登顶率分布">
      <span className="comp-bubble-y-title">登顶率</span>
      <div className="comp-bubble-plane" ref={plane}>
        {quadrants.map((label, index) => <span key={label} className={"comp-bubble-quadrant q" + index}>{label}</span>)}
        {width > 0 && <div className="comp-bubble-guides" aria-hidden="true">
          {winRateTicks.map(tick => <div className="comp-bubble-grid-line" style={{ top: y(maxY * tick) }} key={tick}>
            <span>{Number((maxY * tick * 100).toFixed(1))}%</span>
          </div>)}
          {appearanceTicks.map(({ value, label }) => <span className="comp-bubble-x-tick" style={{ left: x(value) }} key={value}>
            {label}
          </span>)}
          <div className="comp-bubble-median median-x" style={{ left: x(medianX) }} />
          <div className="comp-bubble-median median-y" style={{ top: y(medianY) }} />
          {visiblePlot.map(comp => {
            const point = layout.get(comp.id);
            if (!point) return null;
            const { anchorX, anchorY } = point;
            const dx = point.x - anchorX, dy = point.y - anchorY;
            const shift = Math.hypot(dx, dy);
            return shift >= 4 && <span key={comp.id} className="comp-bubble-leader" data-active={active?.comp.id === comp.id || undefined}
              style={{ left: anchorX, top: anchorY, width: shift, rotate: Math.atan2(dy, dx) + "rad" }} />;
          })}
          {labels.map(({ id, name, ...style }) => <span key={id} className="comp-bubble-label" style={style}>
            {name}
          </span>)}
        </div>}
        {visiblePlot.map(comp => {
          const point = layout.get(comp.id);
          if (!point) return null;
          const size = point.radius * 2;
          return <a key={comp.id} className="comp-bubble-point" data-tier={comp.tier}
            data-active={active?.comp.id === comp.id || selected?.id === comp.id || undefined}
            href={overviewGuideHref(comp.guide, from)} {...selection.events(comp)}
            style={{ left: point.x, top: point.y, "--size": size + "px" } as CSSProperties}>
            <CompPortraits comp={comp} />
          </a>;
        })}
      </div>
      <span className="comp-bubble-x-title">局均出场</span>
    </div>}
    {!visible.length && <p className="comp-overview-empty" role="status">这个梯队暂无阵容</p>}
    {visibleCores.length > 0 && <div className="comp-bubble-core-set">
      <p>核心样本 · 缺同批局均出场</p>
      <ul>{visibleCores.map(comp => <li key={comp.id} data-tier={comp.tier}>
        <a href={overviewGuideHref(comp.guide, from)} {...selection.events(comp)}
          data-selected={selected?.id === comp.id || undefined}
          style={{ "--size": bubbleRadius(comp.topFourRate, width < 600) * 2 + "px" } as CSSProperties}>
          <CompPortraits comp={comp} /><span>{comp.name}</span>
        </a>
      </li>)}</ul>
    </div>}
    {selected && <CompOverviewDetailCard comp={selected} id={selection.id} close={selection.close}
      href={overviewGuideHref(selected.guide, from)} />}
    <div className="comp-bubble-legend">
      {(filter === overviewHeroGroup.id ? [overviewHeroGroup] : compTiers).map(tier =>
        <span data-tier={tier.id} key={tier.id}><i aria-hidden="true" />{tier.label}</span>)}
      <span className="comp-bubble-key">气泡大小代表前四率高低{hasPlot && " · 虚线为本组中位数 · 细线标出原始位置"}</span>
    </div>
    {active && !selected && <CompOverviewTooltip active={active} id={selection.id} />}
  </>;
}
