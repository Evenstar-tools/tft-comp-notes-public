"use client";

import { overviewGroups, overviewGuideHref, overviewMeanLabel, type CompOverview } from "@/domain/comp-overview";
import { tierConditionForBoard, type HomeFields } from "@/domain/owner-content";
import type { Item } from "@/domain/types";
import { CompOverviewDetailCard, CompOverviewTooltip, CompPortraits, useCompOverviewSelection } from "./CompOverviewDetails";
import { ItemIcon } from "./ItemIcon";
import { GuideFeatureBadges } from "./GuideFeatureBadges";
import { OwnerInlineEdit } from "./OwnerPageEditor";

export function CompTierWall({ model, from, conditions, items, cohortLabel, onEditCondition }: {
  model?: CompOverview; from: string; conditions?: HomeFields["tierConditions"]; items: Item[]; onEditCondition?: (teamId: string) => void;
  cohortLabel?: string;
}) {
  const selection = useCompOverviewSelection(true);
  const lines = model?.tierLines;
  const conditionFor = (teamId: string) => tierConditionForBoard(teamId, conditions);
  return <section className="comp-overview comp-tier-wall" aria-labelledby="comp-tier-wall-title">
    <header className="comp-overview-header">
      <h2 id="comp-tier-wall-title">梯队速览</h2>
      {model?.comps.length ? <p>{cohortLabel && cohortLabel + " · "}{model.comps.length} 套阵容
        {lines && <> · <span className="comp-tier-lines" title={lines.fallback ? "常规体系少于 8 套，使用固定分档线" : "按本批常规体系分布计算"}>
          <span>T0 ≤ {lines.t0.toFixed(2)}（登顶率 ≥ {new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 2 }).format(lines.winRate)}）</span>
          {" · "}<span>T1 ≤ {lines.t1.toFixed(2)}</span>{" · "}<span>陷阱 ≥ {lines.trap.toFixed(2)}</span>
        </span></>}
      </p> : cohortLabel && <p className="home-patch-sample">{cohortLabel}</p>}
    </header>
    {model?.comps.length ? overviewGroups.map(tier => {
      const comps = model.comps.filter(comp => comp.tier === tier.id);
      const selected = selection.selected?.tier === tier.id ? selection.selected : undefined;
      return <section key={tier.id} className="comp-tier-row" data-tier={tier.id} aria-labelledby={"comp-tier-" + tier.id}>
        <h3 id={"comp-tier-" + tier.id}><strong>{tier.label}</strong>{tier.description && <span>{tier.description}</span>}</h3>
        <div className="comp-tier-comps">
          <ul>{comps.map(comp => {
            const condition = conditionFor(comp.teamId);
            const label = condition.label.trim();
            const item = condition.itemId ? items.find(item => item.id === condition.itemId) : undefined;
            return <li key={comp.id} className="comp-tier-tile" data-can-edit={!!onEditCondition || undefined}>
              <a href={overviewGuideHref(comp.guide, from)} data-selected={selected?.id === comp.id || undefined}
                data-core-sample={comp.coreWindow ? true : undefined} {...selection.events(comp, label)}>
                <span className="comp-tier-portrait">
                  <CompPortraits comp={comp} />
                  {label && <span className="comp-tier-condition" data-item={item?.id} aria-hidden>
                    {item ? <ItemIcon key={item.id} item={item} size={22} /> : label}
                  </span>}
                </span>
                <span className="comp-tier-name">{comp.name}</span>
                <span className="comp-tier-metrics">
                  <span className="comp-tier-mean">{overviewMeanLabel(comp)}</span>
                  <GuideFeatureBadges features={comp.features} tooltip={false} />
                </span>
              </a>
              {onEditCondition && <div className="comp-tier-edit">
                <OwnerInlineEdit label={"编辑" + comp.name + "的条件"} onClick={() => onEditCondition(comp.teamId)} />
              </div>}
            </li>;
          })}</ul>
          {!comps.length && <p>暂无符合条件的体系</p>}
          {selected && <CompOverviewDetailCard comp={selected} href={overviewGuideHref(selected.guide, from)}
            id={selection.id} close={selection.close} tierWall condition={conditionFor(selected.teamId).label.trim()} />}
        </div>
      </section>;
    }) : <p className="comp-overview-empty">当前版本暂无可比体系样本。</p>}
    {selection.active && !selection.selected && <CompOverviewTooltip active={selection.active} id={selection.id} tierWall
      condition={conditionFor(selection.active.comp.teamId).label.trim()} />}
  </section>;
}
