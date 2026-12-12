import { itemMap, unitMap } from "@/data";
import type { WearerSnapshot } from "@/data/item-wearers";
import { craftingOptions } from "@/domain/item-crafting";
import { gearMatches, gearWearerStats, itemName, itemsByGroup, itemTerms, recipeParts, type GearFilters } from "@/domain/gear-library";
import { gearSampleMinimum } from "@/domain/gear-wearer";
import type { Item } from "@/domain/types";
import { formatGameCount } from "@/lib/game-count";
import { GearWearerSearch } from "./GearWearerSearch";
import { ItemIcon } from "./ItemIcon";
import "./gear-crafting.css";

const shortName = (part: Item) => itemTerms(part).reduce((a, b) => b.length < a.length ? b : a, itemName(part));

export function GearCrafting({ filters, onChange, detailHref, snapshot }: {
  filters: GearFilters; onChange: (next: GearFilters) => void; detailHref: (item: Item) => string;
  snapshot?: WearerSnapshot;
}) {
  const parts = filters.parts ?? [];
  const wearer = unitMap.get(filters.wearer);
  const counts = new Map<string, number>();
  for (const id of parts) counts.set(id, (counts.get(id) ?? 0) + 1);
  const { ready, missing } = craftingOptions(itemsByGroup.all.filter(item => gearMatches(item, filters.query)), parts);

  function add(part: Item) {
    if ((counts.get(part.id) ?? 0) < 2) onChange({ ...filters, parts: [...parts, part.id] });
  }
  function row(item: Item, need?: Item) {
    const record = wearer && snapshot?.items[item.id]?.rows.find(row => row.unitId === wearer.id);
    const stats = snapshot && record && gearWearerStats(record, gearSampleMinimum(item.category, snapshot.minGames));
    return <li key={item.id}>
      <a href={detailHref(item)} aria-label={"查看" + itemName(item) + "详情"}>
        <ItemIcon item={item} size={32} />
        <span>{itemName(item)}<small>{recipeParts(item).map(shortName).join(" + ")}</small></span>
        {!need && wearer && snapshot && item.category === "completed" &&
          <span className="craft-sample">{stats?.mean != null ? "均名 " + stats.mean.toFixed(2) : "暂无达标样本"}
            {stats && <small>{formatGameCount(stats.games)} 场</small>}</span>}
      </a>
      {need && <button type="button" aria-label={itemName(item) + "，补入" + itemName(need)}
        onClick={() => add(need)}>＋{shortName(need)}</button>}
    </li>;
  }
  return <section className="gear-rank gear-crafting" aria-label="散件试合">
    <div className="craft-bag">
      <div className="craft-title"><h2>手中散件</h2>
        {!!parts.length && <button type="button" onClick={() => onChange({ ...filters, parts: [] })}>清空散件</button>}
      </div>
      <div className="craft-parts">
        {itemsByGroup.component.map(part => <button type="button" key={part.id} title={itemName(part)}
          aria-label={"添加" + itemName(part)} disabled={counts.get(part.id) === 2} onClick={() => add(part)}>
          <ItemIcon item={part} size={30} />{shortName(part)}
        </button>)}
      </div>
      <div className="craft-held">
        {[...counts].map(([id, count]) => {
          const part = itemMap.get(id)!;
          return <button key={id} type="button" aria-label={"移除一件" + itemName(part)}
            onClick={() => onChange({ ...filters, parts: parts.filter((_, i) => i !== parts.indexOf(id)) })}>
            <ItemIcon item={part} size={22} />{shortName(part)}{count > 1 && " 2件"}<span aria-hidden="true">×</span>
          </button>;
        })}
      </div>
      <GearWearerSearch filters={filters} onChange={onChange} label="搜英雄看均名，或筛选装备" />
    </div>
    <div className="craft-results">
      <h2 aria-live="polite">可合 {ready.length} 种{wearer && " · " + wearer.name}</h2>
      {ready.length ? <ul>{ready.map(item => row(item))}</ul>
        : <p className="gear-empty">{!parts.length ? "点选手里的散件，同一件可选两次。" :
          filters.query && !missing.length ? "没有匹配的配方，试试清除装备词。" : "再选一件散件即可试合。"}</p>}
      {!!missing.length && <>
        <h2>还差一件</h2>
        <ul>{missing.map(({ item, part }) => row(item, itemMap.get(part)))}</ul>
      </>}
    </div>
  </section>;
}
