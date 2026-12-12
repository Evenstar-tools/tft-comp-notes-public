"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowUpRight, ChevronDown, Link2, X } from "lucide-react";
import { itemMap } from "@/data";
import itemReference from "@/data/item-reference.json";
import { maxLockedGearItems } from "@/domain/conditional-gear";
import { gearBuildCohort, gearBuildUnit } from "@/domain/gear-build-source";
import { gearHref, gearMatches, itemName } from "@/domain/gear-library";
import { sortHeroItems, type HeroItemSample, type HeroItemSource } from "@/domain/hero-insights";
import { heroGearFilters, heroGearLink } from "@/domain/hero-library-url";
import { itemLink } from "@/domain/links";
import { withStatPeriod } from "@/domain/stat-periods";
import type { Unit } from "@/domain/types";
import { formatGameCount } from "@/lib/game-count";
import { ConditionalGear } from "./ConditionalGear";
import { HeroItemPlacementDelta, heroItemDeltaHint } from "./HeroItemPlacementDelta";
import { ItemIcon } from "./ItemIcon";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import "./hero-loadout.css";

const ratio = new Intl.NumberFormat("zh-CN", { style: "percent", maximumFractionDigits: 1 });
const sourceItems: Readonly<Record<string, { pbeId?: string }>> = itemReference.items;
const lockableItems = [...itemMap.values()].filter(item =>
  item.category === "completed" && item.id !== "TFT_Item_ThiefsGloves" && sourceItems[item.id]?.pbeId
);
const lockableIds = new Set(lockableItems.map(item => item.id));
const comparisonHint = "同星级、同为三件装的样本中，带此装备与没带此装备的均名差，按 MetaTFT 口径做样本修正。负数表示名次靠前。";

export function HeroLoadout({ unit, items, gearSource, period, sectionId, params, update }: {
  unit: Unit; items: HeroItemSample[]; gearSource: HeroItemSource; period?: string; sectionId?: string;
  params: URLSearchParams;
  update: (patch: Record<string, string>) => void;
}) {
  const { stars, ids, sort } = heroGearFilters(params, lockableIds, maxLockedGearItems);
  const [gearQuery, setGearQuery] = useState("");
  const [copy, setCopy] = useState<{ path: string; fallback?: string }>();
  const buildId = useId();
  const builds = useRef<HTMLDivElement>(null);
  const lockTrigger = useRef<HTMLButtonElement>(null);
  const supportsBuilds = Boolean(gearBuildCohort() && gearBuildUnit(unit.id));
  const supportsItemLock = supportsBuilds && Boolean(gearBuildCohort(period));
  const supportsComparison = supportsItemLock && gearBuildCohort(period)?.queue === "1100";
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: HeroItemSample[] | null }>();
  const query = new URLSearchParams({ unit: unit.id, stars: String(stars), view: "single" });
  if (period) query.set("stats", period);
  const request = supportsComparison ? "/api/gear-builds?" + query : undefined;
  const requestKey = request + "/" + attempt;
  useEffect(() => {
    if (!request) return;
    const controller = new AbortController();
    fetch(request, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Item samples unavailable");
      const { rows } = await response.json() as { rows: HeroItemSample[] };
      if (!Array.isArray(rows)) throw new Error("Invalid item samples");
      if (!controller.signal.aborted) setResult({ key: requestKey, rows });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ key: requestKey, rows: null });
    });
    return () => controller.abort();
  }, [request, requestKey]);
  const comparison = result?.key === requestKey ? result.rows : undefined;
  const hint = supportsComparison ? comparisonHint : heroItemDeltaHint;
  const visibleSamples = supportsComparison ? comparison ?? [] : items;
  const hasPlacementDelta = visibleSamples.some(row => itemMap.has(row.itemId) && row.placementDelta !== undefined);
  const orderBy = sort === "placementDelta" && !hasPlacementDelta ? "games" : sort;
  const sampledItems = sortHeroItems(visibleSamples, orderBy).map(row => ({ ...row, item: itemMap.get(row.itemId) }));
  const firstWithSample = items.find(row => lockableIds.has(row.itemId));
  const defaultItem = (firstWithSample && itemMap.get(firstWithSample.itemId)) ?? lockableItems[0];
  const defaultIds = defaultItem ? [defaultItem.id] : [];
  const lockedIds = ids ?? defaultIds;
  const lockedItems = lockedIds.flatMap(id => itemMap.get(id) ?? []);
  const atLimit = lockedIds.length >= maxLockedGearItems;
  const order = new Map(items.map(({ itemId }, index) => [itemId, index]));
  const orderedItems = [...lockableItems].sort((a, b) =>
    (order.get(a.id) ?? items.length) - (order.get(b.id) ?? items.length) ||
    itemName(a).localeCompare(itemName(b), "zh-CN")
  );
  const visibleItems = orderedItems.filter(item => gearMatches(item, gearQuery.trim()));
  const sharePath = heroGearLink(unit.id, stars, lockedIds, sort, period);
  async function share() {
    const url = new URL(sharePath, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setCopy({ path: sharePath });
    } catch {
      setCopy({ path: sharePath, fallback: url });
    }
  }
  function lock(ids: string[]) {
    update({ gear: ids.join(",") || "none" });
  }
  function toggleItem(itemId: string) {
    if (lockedIds.includes(itemId)) lock(lockedIds.filter(id => id !== itemId));
    else if (!atLimit) lock([...lockedIds, itemId]);
  }
  function column(field: typeof sort, label: string) {
    const ascending = field !== "games";
    const active = field === orderBy;
    return <th scope="col" aria-sort={active ? ascending ? "ascending" : "descending" : "none"}>
      <button type="button" title={field === "placementDelta" ? hint : "按" + label + (ascending ? "从低到高" : "从高到低")}
        onClick={() => update({ gearSort: field === "games" ? "" : field })}>{label}</button>
    </th>;
  }
  function pickItem(itemId: string) {
    toggleItem(itemId);
    if (window.matchMedia("(max-width: 1100px)").matches) {
      lockTrigger.current?.focus({ preventScroll: true });
      builds.current?.scrollIntoView({ block: "nearest" });
    }
  }

  return <div className="hero-loadout" id={sectionId} tabIndex={sectionId ? -1 : undefined}>
    {supportsComparison && <div className="hero-loadout-scope">
      <label>星级 <select value={stars} onChange={event => update({ stars: event.target.value })}>
        {[1, 2, 3].map(value => <option key={value} value={value}>{value} 星</option>)}
      </select></label>
      <span>三件装样本</span>
      <button type="button" className="hero-loadout-share" onClick={share}>
        <Link2 size={15} aria-hidden /><span aria-live="polite">{copy?.path === sharePath && !copy.fallback ? "链接已复制" : "复制配装链接"}</span>
      </button>
      {copy?.path === sharePath && copy.fallback && <input type="text" aria-label="手动复制配装链接" readOnly
        value={copy.fallback} onFocus={event => event.currentTarget.select()} />}
    </div>}
    <section className="hero-loadout-items" aria-label="单件装备">
      <header>
        <h3>单件装备</h3>
        <div className="hero-loadout-links">
          <a className="hero-loadout-all text-link" href={withStatPeriod(gearHref("radiant", undefined, { wearer: unit.id }), period)}>光明装</a>
          <a className="hero-loadout-all text-link" href={withStatPeriod(gearHref("all", undefined, { wearer: unit.id }), period)}>查看全部装备<ArrowUpRight size={13} aria-hidden="true" /></a>
        </div>
      </header>
      {!supportsComparison && sampledItems.length > 0 && <p className="hero-loadout-empty">全部星级 · 不限件数</p>}
      {sampledItems.length ? <table>
        <thead><tr>
          <th scope="col">装备</th>{column("games", "场数")}{column("mean", "均名")}
          {hasPlacementDelta && column("placementDelta", "名次差")}
          <th scope="col">携带率</th>
        </tr></thead>
        <tbody>{sampledItems.map(({ itemId, item, games, mean, rate, placementDelta }) => {
          if (!item) return null;
          const label = itemName(item);
          const lockable = supportsItemLock && lockableIds.has(itemId);
          const checked = lockedIds.includes(itemId);
          return <tr key={itemId}>
            <th scope="row"><div className="hero-loadout-item">
              {lockable ? <button type="button" className="hero-loadout-pick" aria-pressed={checked} aria-controls={buildId}
                aria-label={"锁定" + label} disabled={atLimit && !checked}
                title={atLimit && !checked ? "先取消一件已锁定的装备" : (checked ? "取消锁定" : "锁定") + label}
                onClick={() => pickItem(itemId)}>
                <ItemIcon item={item} size={26} /><span>{label}</span>
              </button> : <span className="hero-loadout-pick"><ItemIcon item={item} size={26} />{label}</span>}
              <a href={withStatPeriod(itemLink(itemId, unit.id), period)} title={"查看" + label + "属性和战绩"} aria-label={"查看" + label + "属性和战绩"}>
                <ArrowUpRight size={13} aria-hidden />
              </a>
            </div></th>
            <td>{formatGameCount(games)}</td>
            <td>{mean?.toFixed(2) ?? "—"}</td>
            {hasPlacementDelta && <td>{placementDelta === undefined ? "—" : <HeroItemPlacementDelta value={placementDelta} hint={hint} />}</td>}
            <td>{typeof rate === "number" ? ratio.format(rate) : "—"}</td>
          </tr>;
        })}</tbody>
      </table> : supportsComparison && comparison === undefined
        ? <p className="hero-loadout-empty" role="status">正在查单件装备…</p>
        : supportsComparison && comparison === null
          ? <div className="hero-loadout-empty" role="status">
            单件装备暂不可用。<button type="button" className="conditional-gear-more" onClick={() => setAttempt(value => value + 1)}>重试</button>
          </div>
          : <p className="hero-loadout-empty" role="status">暂无达到 {gearSource.minGames} 场的单件样本。</p>}
      {orderBy === "placementDelta" && <p className="hero-loadout-empty">负数表示带这件装备的样本名次更靠前。</p>}
    </section>
    {supportsBuilds && <div className="hero-loadout-builds" id={buildId} ref={builds}>
      <ConditionalGear lockedItems={supportsItemLock ? lockedItems : []} wearer={unit.id} fixedWearer period={period} selectedStars={supportsComparison ? stars : undefined} holdControl={supportsItemLock ?
        <><Popover onOpenChange={open => { if (!open) setGearQuery(""); }}>
          <PopoverTrigger asChild>
            <button type="button" className="hero-loadout-lock" ref={lockTrigger}
              aria-label={"锁定装备，已选 " + lockedIds.length + " 件，最多 2 件"}>
              <span>锁定装备</span>
              <span className="hero-loadout-lock-count">{lockedIds.length}/{maxLockedGearItems}</span>
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </PopoverTrigger>
          <PopoverContent align="end" collisionPadding={12} className="hero-loadout-lock-menu" aria-label="锁定装备"
            onOpenAutoFocus={event => { if (window.matchMedia("(max-width: 760px)").matches) event.preventDefault(); }}>
            <div className="hero-loadout-lock-menu-header">
              <strong>最多勾选两件</strong>
              <button type="button" disabled={!lockedIds.length} onClick={() => lock([])}>清空</button>
            </div>
            <input type="search" aria-label="搜索可锁定装备" placeholder="搜索装备" value={gearQuery}
              onChange={event => setGearQuery(event.target.value)} />
            <div className="hero-loadout-lock-options" role="group" aria-label="可锁定装备">
              {visibleItems.map(item => {
                const checked = lockedIds.includes(item.id);
                return <label className="hero-loadout-lock-option" key={item.id}>
                  <input type="checkbox" checked={checked} disabled={atLimit && !checked} onChange={() => toggleItem(item.id)} />
                  <ItemIcon item={item} size={22} /><span>{itemName(item)}</span>
                </label>;
              })}
              {!visibleItems.length && <p className="hero-loadout-empty">没有匹配的装备</p>}
            </div>
          </PopoverContent>
        </Popover>
        {lockedItems.length > 0 && <div className="hero-loadout-active" role="group" aria-label="已锁定装备">
          {lockedItems.map(item => <button key={item.id} type="button" aria-label={"取消锁定" + itemName(item)}
            onClick={() => { toggleItem(item.id); lockTrigger.current?.focus({ preventScroll: true }); }}>
            <ItemIcon item={item} size={20} />{itemName(item)}<X size={14} aria-hidden />
          </button>)}
          {lockedItems.length > 1 && <button type="button" onClick={() => { lock([]); lockTrigger.current?.focus({ preventScroll: true }); }}>清空</button>}
        </div>}</> : null
      } />
    </div>}
  </div>;
}
