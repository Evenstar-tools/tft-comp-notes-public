"use client";

import { CircleHelp } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { equipmentLabel } from "@/domain/guide-equipment";
import { gearSlots, partPriorities, inventoryItemKey, type EquippedMember } from "@/domain/gear-planner";
import type { Item } from "@/domain/types";
import { ItemIcon } from "./ItemIcon";
import "./part-priority.css";

const noSubscription = () => () => {};

export function PartPriority({ members, items, active, onSelect }: {
  members: EquippedMember[]; items: Map<string,Item>; active?: string; onSelect: (value?: string) => void;
}) {
  const [explain, setExplain] = useState(false);
  const interactive = useSyncExternalStore(noSubscription, () => true, () => false);
  const needs = partPriorities(gearSlots(members, items));
  if (!needs.length) return null;
  const selected = needs.find(row => row.id === active);
  const part = selected && items.get(selected.id);
  return <section className="part-priority" aria-label="散件优先级">
    <div className="part-heading">
      <h4>散件优先级</h4>
      <button type="button" disabled={!interactive} aria-expanded={explain} aria-label="散件排序说明" onClick={() => setExplain(!explain)}><CircleHelp size={15}/></button>
      <span>按本盘推荐装</span>
    </div>
    {explain && <p>数字为做齐推荐装的总用量。每份散件按主 C 3 分、主坦 2 分、其余 1 分累加排序，同分优先主 C。选中散件看去向。</p>}
    <div className="part-strip">
      {needs.map(({ id, count }) => {
        const item = items.get(id)!;
        return <button key={id} type="button" disabled={!interactive} title={item.name} aria-label={item.name + " × " + count}
          aria-pressed={active === id} onClick={() => onSelect(active === id ? undefined : id)}>
          <ItemIcon item={item} size={25}/><b>{count}</b>
        </button>;
      })}
    </div>
    {selected && part && <div className="part-destinations">
      <div><strong>{part.name}</strong><a href={"/?gear=" + inventoryItemKey(part)}>用它选阵 →</a></div>
      {members.map(member => {
        const uses = selected.uses.filter(slot => slot.member === member);
        if (!uses.length) return null;
        return <p key={member.piece.instanceId}>{member.unit.name} · {uses.map(({item,parts}) =>
          equipmentLabel(item) + (parts[0] === parts[1] ? "（用两件）" : "")).join("、")}</p>;
      })}
    </div>}
  </section>;
}
