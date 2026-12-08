"use client";

import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { compTiers, groupOverviewPoints, overviewGroups, overviewHeroGroup, overviewAppearanceAxis, overviewGuideHref, overviewMedian, overviewRepresentatives, placeOverviewLabels, type CompOverview, type OverviewGroup } from "@/domain/comp-overview";
import { CompOverviewDetailCard, CompOverviewTooltip, CompPortraits, overviewPercent, useCompOverviewSelection } from "./CompOverviewDetails";

type BubbleFilter = OverviewGroup | "all";
const filters = [{ id: "all", label: "常规总览" }, ...overviewGroups] as const;
const quadrants = ["冷门高上限", "热门强势", "冷门低上限", "热门但登顶难"];
const winRateTicks = [0, 0.2, 0.4, 0.6, 0.8, 1];
const markerSize = (topFourRate: number, compact: boolean) => compact ? 18 + 14 * topFourRate : 24 + 17 * topFourRate;

export function CompBubbleChart({ model, from, cohortLabel }: { model?: CompOverview; from: string; cohortLabel?: string }) {
  const [filter, setFilter] = useState<BubbleFilter>("all");
  const heroView = filter === overviewHeroGroup.id;
  const comps = useMemo(() => model?.comps.filter(comp => (comp.tier === overviewHeroGroup.id) === heroView) ?? [],
    [model, heroView]);
  const plotted = comps.filter(comp => comp.appearances !== null);
  const sampleLabel = heroView ? "套英雄强化" : "套阵容";
  return <section className="comp-overview comp-bubble-chart" aria-labelledby="comp-bubble-title">
    <header className="comp-overview-header">
      <h2 id="comp-bubble-title">四象限强度</h2>
      {plotted.length > 0 ? <p>{cohortLabel && cohortLabel + " · "}{plotted.length} {sampleLabel}</p> :
        cohortLabel && <p className="home-patch-sample">{cohortLabel}</p>}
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
  const nearby = useRef<HTMLElement>(null);
  const nearbyId = useId();
  const [showAll, setShowAll] = useState(false);
  const [clusterId, setClusterId] = useState<string>();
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
  const missingAppearances = visible.filter(comp => comp.appearances === null);
  const active = selection.active;
  const { max: maxX, ticks: appearanceTicks } = overviewAppearanceAxis(Math.max(...plotted.map(comp => comp.appearances)));
  const maxY = Math.ceil(Math.max(0.05, ...plotted.map(comp => comp.winRate)) * 20) / 20;
  const medianX = overviewMedian(plotted.map(comp => comp.appearances));
  const medianY = overviewMedian(plotted.map(comp => comp.winRate));
  const representatives = overviewRepresentatives(plotted, medianX, medianY);
  const hasRange = filter === "all" && representatives.length < plotted.length;
  const visiblePlot = hasRange && !showAll ? representatives : plotted.filter(comp => filter === "all" || comp.tier === filter);
  const compact = width < 580;
  const inset = compact ? 14 : 20;
  const x = (value: number) => inset + value / maxX * (width - 2 * inset);
  const y = (value: number) => height - inset - value / maxY * (height - 2 * inset);
  const plotBounds = { left: x(0), right: width - x(maxX) };
  const points = width > 2 * inset && height > 2 * inset ? [...visiblePlot]
    .sort((a, b) => b.games - a.games || a.id.localeCompare(b.id))
    .map(comp => ({
      id: comp.id, x: x(comp.appearances), y: y(comp.winRate),
      radius: markerSize(comp.topFourRate, compact) / 2, comp,
    })) : [];
  const clusters = groupOverviewPoints(points);
  const expanded = clusters.find(group => group.members.length && group.anchor.id === clusterId);
  const expandedId = expanded?.anchor.id;
  const selected = visible.find(comp => comp.id === selection.selected?.id);
  const labels = width >= 620 ? placeOverviewLabels(clusters.flatMap(({ anchor, members }) => members.length ? [] : [{
    ...anchor, name: anchor.comp.name, tier: anchor.comp.tier, appearances: anchor.comp.appearances,
  }]), width, height, clusters.map(group => group.anchor)) : [];
  useLayoutEffect(() => {
    if (expandedId && compact) nearby.current?.scrollIntoView({ block: "nearest" });
  }, [expandedId, compact]);

  function clearSelection() {
    selection.reset();
    setClusterId(undefined);
  }

  return <>
    <div className="comp-bubble-controls">
      <div className="comp-bubble-filters chip-group" role="group" aria-label="按梯队筛选气泡">
        {filters.map(tier => <button key={tier.id} type="button" className="chip" data-tier={tier.id}
          aria-pressed={filter === tier.id} onClick={() => { onFilter(tier.id); clearSelection(); }}>
          {tier.id !== "all" && <i aria-hidden="true" />}{tier.label}
        </button>)}
      </div>
      {hasRange && <div className="comp-bubble-filters chip-group" role="group" aria-label="气泡显示范围">
        <button type="button" className="chip" aria-pressed={!showAll} onClick={() => { setShowAll(false); clearSelection(); }}>
          代表阵容 {representatives.length}
        </button>
        <button type="button" className="chip" aria-pressed={showAll} onClick={() => { setShowAll(true); clearSelection(); }}>全部</button>
      </div>}
    </div>
    {hasPlot && <div className="comp-bubble-frame" aria-label="局均出场与登顶率分布">
      <span className="comp-bubble-y-title">登顶率</span>
      <div className="comp-bubble-plane" ref={plane}>
        {quadrants.map((label, index) => <span key={label} className={"comp-bubble-quadrant q" + index}>{label}</span>)}
        {width > 0 && <div className="comp-bubble-guides" aria-hidden="true">
          <span className="comp-bubble-axis" style={{ left: x(0), top: y(maxY), height: y(0) - y(maxY) }} />
          {winRateTicks.map(tick => <div className="comp-bubble-grid-line" style={{ ...plotBounds, top: y(maxY * tick) }} key={tick}>
            <span style={{ right: `calc(100% + ${inset + 3}px)` }}>{Number((maxY * tick * 100).toFixed(1))}%</span>
          </div>)}
          {appearanceTicks.map(({ value, label }) => <span className="comp-bubble-x-tick" style={{ left: x(value) }} key={value}>
            {label}
          </span>)}
          <div className="comp-bubble-median median-x" style={{ left: x(medianX), top: y(maxY), height: y(0) - y(maxY) }} />
          <div className="comp-bubble-median median-y" style={{ ...plotBounds, top: y(medianY) }} />
          {labels.map(({ id, name, ...style }) => <span key={id} className="comp-bubble-label" style={style}>
            {name}
          </span>)}
        </div>}
        {clusters.flatMap(({ anchor, members }) => {
          const { comp } = anchor;
          const markStyle = { left: anchor.x, top: anchor.y, "--size": anchor.radius * 2 + "px" } as CSSProperties;
          if (members.length) return [
            ...members.map(mark => <span key={mark.id} className="comp-bubble-position" aria-hidden="true" data-tier={mark.comp.tier}
              data-comp-id={mark.id} data-active={selected?.id === mark.id || undefined} style={{ left: mark.x, top: mark.y }} />),
            <button key={anchor.id} type="button" className="comp-bubble-point comp-bubble-stack" style={markStyle}
              data-comp-id={anchor.id} data-members={members.length + 1} aria-label={`查看 ${members.length + 1} 套相近阵容`}
              aria-expanded={expanded?.anchor.id === anchor.id} aria-controls={expanded?.anchor.id === anchor.id ? nearbyId : undefined}
              onClick={() => {
                selection.reset();
                setClusterId(expanded?.anchor.id === anchor.id ? undefined : anchor.id);
              }}>{members.length + 1}</button>,
          ];
          return <a key={comp.id} className="comp-bubble-point" data-tier={comp.tier} data-comp-id={comp.id}
            data-active={active?.comp.id === comp.id || selected?.id === comp.id || undefined}
            href={overviewGuideHref(comp.guide, from)} {...selection.events(comp)}
            style={markStyle}>
            <CompPortraits comp={comp} primaryOnly />
          </a>;
        })}
      </div>
      <span className="comp-bubble-x-title">局均出场</span>
    </div>}
    {expanded && <section className="comp-bubble-nearby" ref={nearby} id={nearbyId} aria-label="相近阵容">
      <header>
        <h3>相近阵容</h3>
        <button className="comp-overview-close" type="button" aria-label="收起相近阵容" onClick={clearSelection}>×</button>
      </header>
      <ul>
        {[expanded.anchor, ...expanded.members].map(({ comp }) => <li key={comp.id}>
          <button type="button" data-tier={comp.tier} aria-pressed={selected?.id === comp.id}
            onClick={() => selection.pick(comp)}>
            <CompPortraits comp={comp} primaryOnly />
            <span>{comp.name}</span>
            <span className="comp-bubble-nearby-metrics" aria-label={`局均出场 ${comp.appearances.toFixed(3)}，登顶率 ${overviewPercent(comp.winRate)}`}>
              {comp.appearances.toFixed(3)} · {overviewPercent(comp.winRate)}
            </span>
          </button>
        </li>)}
      </ul>
    </section>}
    {!visible.length && <p className="comp-overview-empty" role="status">这个梯队暂无阵容</p>}
    {missingAppearances.length > 0 && <div className="comp-bubble-core-set">
      <p>缺同批局均出场</p>
      <ul>{missingAppearances.map(comp => <li key={comp.id} data-tier={comp.tier}>
        <a href={overviewGuideHref(comp.guide, from)} {...selection.events(comp)}
          data-selected={selected?.id === comp.id || undefined}
          style={{ "--size": markerSize(comp.topFourRate, compact) + "px" } as CSSProperties}>
          <CompPortraits comp={comp} primaryOnly /><span>{comp.name}</span>
        </a>
      </li>)}</ul>
    </div>}
    {selected && <CompOverviewDetailCard comp={selected} id={selection.id} close={selection.close}
      href={overviewGuideHref(selected.guide, from)} />}
    <div className="comp-bubble-legend">
      {(filter === overviewHeroGroup.id ? [overviewHeroGroup] : compTiers).map(tier =>
        <span data-tier={tier.id} key={tier.id}><i aria-hidden="true" />{tier.label}</span>)}
      {hasPlot && <span className="comp-bubble-key">头像大小 · 前四率　虚线 · 中位数
        {clusters.some(group => group.members.length > 0) && "　数字 · 相近阵容"}
      </span>}
    </div>
    {active && !selected && <CompOverviewTooltip active={active} id={selection.id} />}
  </>;
}
