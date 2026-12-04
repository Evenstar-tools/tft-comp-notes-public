"use client";

import { compTiers, overviewGuideHref, type CompOverview } from "@/domain/comp-overview";
import { formatRecommendationMean } from "@/domain/guide-family-stats";
import { CompOverviewDetailCard, CompOverviewTooltip, CompPortraits, useCompOverviewSelection } from "./CompOverviewDetails";

export function CompTierWall({ model, from }: { model?: CompOverview; from: string }) {
  const selection = useCompOverviewSelection();
  return <section className="comp-overview comp-tier-wall" aria-labelledby="comp-tier-wall-title">
    <header className="comp-overview-header">
      <h2 id="comp-tier-wall-title">梯队速览</h2>
      {!!model?.comps.length && <p>近 {model.days} 天 · {model.comps.length} 套体系</p>}
    </header>
    {model?.comps.length ? compTiers.map(tier => {
      const comps = model.comps.filter(comp => comp.tier === tier.id);
      const selected = selection.selected?.tier === tier.id ? selection.selected : undefined;
      return <section key={tier.id} className="comp-tier-row" data-tier={tier.id} aria-labelledby={"comp-tier-" + tier.id}>
        <h3 id={"comp-tier-" + tier.id}><strong>{tier.label}</strong><span>{tier.description}</span></h3>
        <div className="comp-tier-comps">
          <ul>{comps.map(comp => <li key={comp.id}>
            <a href={overviewGuideHref(comp.guide, from)} data-selected={selected?.id === comp.id || undefined} {...selection.events(comp)}>
              <CompPortraits comp={comp} />
              <span className="comp-tier-name">{comp.name}</span>
              <span className="comp-tier-mean">{formatRecommendationMean(comp.mean)}</span>
            </a>
          </li>)}</ul>
          {!comps.length && <p>暂无符合条件的体系</p>}
          {selected && <CompOverviewDetailCard comp={selected} href={overviewGuideHref(selected.guide, from)}
            id={selection.id} close={selection.close} />}
        </div>
      </section>;
    }) : <p className="comp-overview-empty">当前版本暂无可比体系样本。</p>}
    {selection.active && !selection.selected && <CompOverviewTooltip active={selection.active} id={selection.id} />}
  </section>;
}
