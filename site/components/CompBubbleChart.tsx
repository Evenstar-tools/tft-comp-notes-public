"use client";

import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { compTiers, overviewGuideHref, overviewMedian, placeOverviewBubbles, type CompOverview, type CompTier } from "@/domain/comp-overview";
import { CompOverviewDetailCard, CompOverviewTooltip, CompPortraits, useCompOverviewSelection } from "./CompOverviewDetails";

const filters = [{ id: "all", label: "总览" }, ...compTiers] as const;
const quadrants = ["冷门高上限", "热门强势", "冷门低上限", "热门但登顶难"];
const ticks = [0, 0.25, 0.5, 0.75, 1];

export function CompBubbleChart({ model, from }: { model?: CompOverview; from: string }) {
  return <section className="comp-overview comp-bubble-chart" aria-labelledby="comp-bubble-title">
    <header className="comp-overview-header">
      <h2 id="comp-bubble-title">四象限强度</h2>
      {!!model?.comps.length && <p>近 {model.days} 天 · {model.comps.length} 套体系</p>}
    </header>
    {model?.comps.length ? <CompBubblePlot comps={model.comps} from={from} /> :
      <p className="comp-overview-empty">当前版本暂无可比体系样本。</p>}
  </section>;
}

function CompBubblePlot({ comps, from }: { comps: CompOverview["comps"]; from: string }) {
  const [filter, setFilter] = useState<CompTier | "all">("all");
  const selection = useCompOverviewSelection();
  const plane = useRef<HTMLDivElement>(null);
  const [{ width, height }, setSize] = useState({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const plot = plane.current;
    if (!plot) return;
    const resize = () => setSize({ width: plot.clientWidth, height: plot.clientHeight });
    const observer = new ResizeObserver(resize);
    resize();
    observer.observe(plot);
    return () => observer.disconnect();
  }, []);

  const visible = comps.filter(comp => filter === "all" || comp.tier === filter);
  const selected = visible.find(comp => comp.id === selection.selected?.id);
  const active = selection.active;
  const maxX = Math.ceil(Math.max(0.1, ...comps.map(comp => comp.appearances)) * 10) / 10;
  const maxY = Math.ceil(Math.max(0.05, ...comps.map(comp => comp.winRate)) * 20) / 20;
  const medianX = overviewMedian(comps.map(comp => comp.appearances));
  const medianY = overviewMedian(comps.map(comp => comp.winRate));
  const inset = 24;
  const x = (value: number) => inset + value / maxX * (width - 2 * inset);
  const y = (value: number) => height - inset - value / maxY * (height - 2 * inset);
  const layout = useMemo(() => {
    if (width < 2 * inset || height < 2 * inset) return new Map<string, ReturnType<typeof placeOverviewBubbles>[number]>();
    const compact = width < 580;
    const points = comps.map(comp => ({
      id: comp.id,
      x: inset + comp.appearances / maxX * (width - 2 * inset),
      y: height - inset - comp.winRate / maxY * (height - 2 * inset),
      radius: compact ? 11 + 10 * comp.topFourRate : 15 + 13 * comp.topFourRate,
    }));
    // On narrow plots, place the crowded low-appearance edge before points with room to move right.
    if (compact) points.sort((a, b) => a.x - b.x);
    const placed = placeOverviewBubbles(points, width, height, compact ? 88 : 76);
    return new Map(placed.map(point => [point.id, point]));
  }, [comps, width, height, maxX, maxY]);

  const labels = new Map<string, { left: number; top: number; width: number }>();
  if (width >= 620) {
    for (const comp of [...visible].sort((a, b) => b.games - a.games)) {
      if (labels.size === 4) break;
      const point = layout.get(comp.id);
      if (!point) continue;
      const labelWidth = Math.ceil(comp.name.length * 12 + 10);
      const left = Math.min(width - labelWidth - 4, Math.max(4, point.x - labelWidth / 2));
      const top = point.y - point.radius - 23;
      const overlaps = visible.some(other => {
        const neighbour = layout.get(other.id);
        return neighbour && other.id !== comp.id && neighbour.x + neighbour.radius + 2 > left &&
          neighbour.x - neighbour.radius - 2 < left + labelWidth &&
          neighbour.y + neighbour.radius + 2 > top && neighbour.y - neighbour.radius - 2 < top + 20;
      });
      const labelOverlap = [...labels.values()].some(label => label.left + label.width > left &&
        label.left < left + labelWidth && Math.abs(label.top - top) < 20);
      if (top >= 4 && !overlaps && !labelOverlap) labels.set(comp.id, { left, top, width: labelWidth });
    }
  }

  return <>
    <div className="comp-bubble-filters chip-group" role="group" aria-label="按梯队筛选气泡">
      {filters.map(tier => <button key={tier.id} type="button" className="chip" data-tier={tier.id}
        aria-pressed={filter === tier.id} onClick={() => { setFilter(tier.id); selection.reset(); }}>
        {tier.id !== "all" && <i aria-hidden="true" />}{tier.label}
      </button>)}
    </div>
    <div className="comp-bubble-frame" aria-label="局均出场与登顶率分布">
      <span className="comp-bubble-y-title">登顶率</span>
      <div className="comp-bubble-plane" ref={plane}>
        {quadrants.map((label, index) => <span key={label} className={"comp-bubble-quadrant q" + index}>{label}</span>)}
        {width > 0 && <div className="comp-bubble-guides" aria-hidden="true">
          {ticks.map(tick => <div className="comp-bubble-grid-line" style={{ top: y(maxY * tick) }} key={tick}>
            <span>{Number((maxY * tick * 100).toFixed(1))}%</span>
          </div>)}
          {ticks.map(tick => <span className="comp-bubble-x-tick" style={{ left: x(maxX * tick) }} key={tick}>
            {(maxX * tick).toFixed(2)}
          </span>)}
          <div className="comp-bubble-median median-x" style={{ left: x(medianX) }} />
          <div className="comp-bubble-median median-y" style={{ top: y(medianY) }} />
          {visible.map(comp => {
            const point = layout.get(comp.id);
            if (!point) return null;
            const { anchorX, anchorY } = point;
            const dx = point.x - anchorX, dy = point.y - anchorY;
            const shift = Math.hypot(dx, dy);
            return shift >= 4 && <span key={comp.id} className="comp-bubble-leader" data-active={active?.comp.id === comp.id || undefined}
              style={{ left: anchorX, top: anchorY, width: shift, rotate: Math.atan2(dy, dx) + "rad" }} />;
          })}
          {[...labels].map(([id, style]) => <span key={id} className="comp-bubble-label" style={style}>
            {visible.find(comp => comp.id === id)?.name}
          </span>)}
        </div>}
        {visible.map(comp => {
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
        {!visible.length && <p className="comp-bubble-no-tier" role="status">这个梯队暂无体系</p>}
      </div>
      <span className="comp-bubble-x-title">局均出场</span>
    </div>
    {selected && <CompOverviewDetailCard comp={selected} id={selection.id} close={selection.close}
      href={overviewGuideHref(selected.guide, from)} />}
    <div className="comp-bubble-legend">
      {compTiers.map(tier => <span data-tier={tier.id} key={tier.id}><i aria-hidden="true" />{tier.label}</span>)}
      <span className="comp-bubble-key">气泡大小代表前四率高低 · 虚线为全量中位数 · 细线标出原始位置</span>
    </div>
    {active && !selected && <CompOverviewTooltip active={active} id={selection.id} />}
  </>;
}
