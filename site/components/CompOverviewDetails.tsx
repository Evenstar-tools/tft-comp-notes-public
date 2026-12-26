"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { ArrowUpRight, X } from "lucide-react";
import { overviewMeanLabel, overviewPickRateLabel, type OverviewComp } from "@/domain/comp-overview";
import { formatGameCount } from "@/lib/game-count";
import { guideFeatureText } from "./GuideFeatureBadges";
import { riseDescription } from "./TrendBadge";
import { ItemIcon } from "./ItemIcon";

export const overviewPercent = (rate: number) => (rate * 100).toFixed(1) + "%";

function CompPortrait({ portrait }: { portrait: NonNullable<OverviewComp["primary"]> }) {
  const [src, setSrc] = useState<string | undefined>(portrait.src);
  return src ? <img src={src} alt="" title={portrait.name} draggable={false}
    onError={() => setSrc(src === portrait.src ? portrait.fallback : undefined)} /> : <span aria-hidden="true">·</span>;
}

export function CompPortraits({ comp, primaryOnly = false, byCost = false }: { comp: OverviewComp; primaryOnly?: boolean; byCost?: boolean }) {
  const primary = byCost ? comp.authoredCarry ?? comp.primary : comp.primary;
  return <span className="comp-overview-portraits" aria-hidden="true">
    <span className="comp-overview-primary">{primary ? <CompPortrait key={primary.src} portrait={primary} /> : "·"}</span>
    {!primaryOnly && !byCost && comp.secondary && <span className="comp-overview-secondary">
      <CompPortrait key={comp.secondary.src} portrait={comp.secondary} />
    </span>}
  </span>;
}

export function useCompOverviewSelection(tierWall = false) {
  const id = useId();
  const [hover, setHover] = useState<{ comp: OverviewComp; element: HTMLElement }>();
  const [focus, setFocus] = useState<typeof hover>();
  const [selected, setSelected] = useState<OverviewComp>();
  const active = hover ?? focus;
  return {
    id, active, selected,
    pick: (comp: OverviewComp) => { setHover(undefined); setFocus(undefined); setSelected(comp); },
    close: () => setSelected(undefined),
    reset: () => { setSelected(undefined); setHover(undefined); setFocus(undefined); },
    events: (comp: OverviewComp, condition?: string) => ({
      "aria-label": [comp.name, condition && "条件 " + condition, !comp.noSample && "均名 " + overviewMeanLabel(comp),
        !tierWall && comp.coreWindow && "核心样本", "查看攻略"].filter(Boolean).join("，"),
      "aria-describedby": (selected ?? active?.comp)?.id === comp.id ? id : undefined,
      onPointerEnter: (event: React.PointerEvent<HTMLAnchorElement>) => {
        if (event.pointerType === "mouse") setHover({ comp, element: event.currentTarget });
      },
      onPointerLeave: () => setHover(undefined),
      onFocus: (event: React.FocusEvent<HTMLAnchorElement>) => {
        if (event.currentTarget.matches(":focus-visible") && !matchMedia("(hover: none)").matches) {
          setFocus({ comp, element: event.currentTarget });
        }
      },
      onBlur: () => setFocus(undefined),
      onKeyDown: (event: React.KeyboardEvent<HTMLAnchorElement>) => {
        if (event.key === "Escape") { setHover(undefined); setFocus(undefined); setSelected(undefined); }
      },
      onClick: (event: MouseEvent<HTMLAnchorElement>) => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        const pointer = "pointerType" in event.nativeEvent ? event.nativeEvent.pointerType : "";
        if (pointer === "touch" || pointer === "pen" || matchMedia("(hover: none)").matches) {
          event.preventDefault();
          setHover(undefined);
          setFocus(undefined);
          setSelected(comp);
        }
      },
    }),
  };
}

function CompMetrics({ comp, condition, tierWall }: { comp: OverviewComp; condition?: string; tierWall?: boolean }) {
  const conditions = comp.itemConditions;
  const firstWearer = conditions?.[0]?.unitName;
  const sharedWearer = firstWearer && conditions?.every(row => row.unitName === firstWearer) ? firstWearer : undefined;
  return <>
    <strong>{comp.name}</strong>
    <div className="comp-overview-tags">
      {tierWall ? <span>{comp.playstyle}</span> : <>
        {comp.rating && <span>站内 {comp.rating}</span>}
        {comp.coreWindow && <span title={comp.coreWindow}>核心样本</span>}
        {comp.style && <span>{comp.style}</span>}
      </>}
      {condition && <span className="comp-overview-condition">{condition}</span>}
    </div>
    {!comp.noSample && <dl>
      <div><dt>{conditions?.length ? "体系均名" : "均名"}</dt><dd>{overviewMeanLabel(comp)}</dd></div>
      {comp.appearances !== null && <div><dt>出场率</dt><dd>{overviewPickRateLabel(comp.appearances)}</dd></div>}
      <div><dt>登顶率</dt><dd>{overviewPercent(comp.winRate)}</dd></div>
      <div><dt>前四率</dt><dd>{overviewPercent(comp.topFourRate)}</dd></div>
      <div><dt>样本场次</dt><dd>{formatGameCount(comp.games)}</dd></div>
    </dl>}
    {tierWall && comp.unapprovedCore && <p className="comp-overview-feature">{comp.unapprovedCore}</p>}
    {comp.rise && <p className="comp-overview-feature">{riseDescription(comp.rise)}</p>}
    {!!conditions?.length && <table className="comp-overview-item-conditions" aria-label="装备条件战绩">
      <thead><tr>
        <th scope="col">{sharedWearer ? sharedWearer + "带装" : "装备条件"}</th>
        <th scope="col">均名</th>
        <th scope="col">场次</th>
      </tr></thead>
      <tbody>{conditions.map(({ item, unitName, mean, games }) => <tr key={unitName + ":" + item.id}>
        <th scope="row"><span>
          <ItemIcon item={item} size={19} />
          <span>{sharedWearer ? item.name : unitName + " · " + item.name}</span>
        </span></th>
        <td>{overviewMeanLabel({ mean })}</td>
        <td>{formatGameCount(games)}</td>
      </tr>)}</tbody>
    </table>}
    {comp.features?.map(feature => {
      const { label, description } = guideFeatureText(feature);
      return <p className="comp-overview-feature" key={description}><b>{label}</b> · {description}</p>;
    })}
  </>;
}

export function CompOverviewTooltip({ active, id, condition, tierWall }: {
  active: NonNullable<ReturnType<typeof useCompOverviewSelection>["active"]>; id: string; condition?: string; tierWall?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const place = () => {
      const box = ref.current;
      if (!box) return;
      const anchor = active.element.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = box;
      const left = Math.max(8, Math.min(anchor.left + (anchor.width - width) / 2, document.documentElement.clientWidth - width - 8));
      const below = anchor.bottom + height + 16 <= window.innerHeight;
      const top = below ? anchor.bottom + 8 : Math.max(8, anchor.top - height - 8);
      box.style.left = left + "px";
      box.style.top = top + "px";
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [active]);
  return createPortal(<div className="comp-overview-tooltip comp-overview-details" role="tooltip" ref={ref}
    id={id} data-tier={active.comp.tier}>
    <CompMetrics comp={active.comp} condition={condition} tierWall={tierWall} />
    <small>查看攻略 <ArrowUpRight size={12} aria-hidden /></small>
  </div>, document.body);
}

export function CompOverviewDetailCard({ comp, href, id, close, condition, tierWall }: {
  comp: OverviewComp; href: string; id: string; close: () => void; condition?: string; tierWall?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => { ref.current?.scrollIntoView({ block: "nearest" }); }, [comp.id]);
  return <section className="comp-overview-detail-card comp-overview-details" ref={ref} id={id} data-tier={comp.tier}
    aria-label={comp.name + (comp.noSample ? "攻略" : "数据")}>
    <button type="button" className="comp-overview-close" aria-label={comp.noSample ? "关闭阵容详情" : "关闭阵容数据"} onClick={close}><X size={16} /></button>
    <CompMetrics comp={comp} condition={condition} tierWall={tierWall} />
    <a href={href} className="text-link">查看攻略 <ArrowUpRight size={14} aria-hidden /></a>
  </section>;
}
