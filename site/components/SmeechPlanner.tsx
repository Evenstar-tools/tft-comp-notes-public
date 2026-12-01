"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import Image from "next/image";
import { ArrowUpRight, Check, ChevronDown, Plus, Search, X } from "lucide-react";
import { itemMap, season, traitMap, unitLabel, unitMap } from "@/data";
import catalog from "@/data/medley-groups.json";
import { emblemItemId } from "@/domain/links";
import { isSmeechCandidate } from "@/domain/smeech-links";
import {
  defaultSmeechInput, smeechEmblemIds, smeechPlannerPath, solveSmeech,
  type SmeechBoard, type SmeechGuideBoard, type SmeechInput,
} from "@/domain/smeech-solver";
import type { Unit } from "@/domain/types";
import { hasUnlockCondition } from "@/domain/unlocks";
import { unitSearchNames } from "@/domain/unit-search.mjs";
import { trackToolAction } from "@/lib/analytics";
import { ItemIcon } from "./ItemIcon";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

const candidates = season.units.filter(isSmeechCandidate);
const locked = candidates.filter(hasUnlockCondition);
const lockedIds = new Set(locked.map(unit => unit.id));
const names = new Map(candidates.map(unit => [unit.id, unitSearchNames(unit).map(name => name.toLowerCase())]));
const costs = [1, 2, 3, 4, 5];

function Avatar({ unit, size }: { unit: Unit; size: number }) {
  return <Image className="smeech-avatar" src={unit.image} alt="" width={size} height={size} unoptimized />;
}

function TrayPopover({ label, trigger, children, align = "end", open, onOpenChange }: {
  label: string; trigger: ReactNode; children: ReactNode; align?: "start" | "end"; open?: boolean; onOpenChange?: (open: boolean) => void;
}) {
  return <Popover open={open} onOpenChange={onOpenChange}>
    <PopoverTrigger className="smeech-control">{trigger}</PopoverTrigger>
    <PopoverContent aria-label={label} className="smeech-popover" sideOffset={8} collisionPadding={12} align={align}>
      {children}
    </PopoverContent>
  </Popover>;
}

function TraySearch({ label, value, onChange, onSubmit }: {
  label: string; value: string; onChange: (value: string) => void; onSubmit?: () => void;
}) {
  return <label className="smeech-search">
    <Search size={16} aria-hidden />
    <input type="search" aria-label={label} placeholder={label} value={value}
      onChange={event => onChange(event.target.value)} onKeyDown={event => {
        if (event.key === "Enter") onSubmit?.();
      }} />
  </label>;
}

function SmeechResult({ result, best, hand, members, from }: {
  result: SmeechBoard; best: boolean; hand: ReadonlySet<string>; members: ReadonlySet<string>; from: string;
}) {
  const groups = [
    { label: "主坦", ids: result.tanks, role: "tank" },
    { label: "主 C · 接装", ids: result.carries, role: "carry" },
    { label: "羁绊拼图", ids: result.flex, role: "flex" },
  ];
  const editor = "/editor?" + new URLSearchParams({ combo: result.unitIds.join("."), from });
  return <article className="smeech-result" data-best={best || undefined}>
    <header className="smeech-result-head">
      <div className="smeech-stats">
        <span><strong>{result.activeTraits.length}</strong> 羁绊</span>
        {!!members.size && <span data-medley={result.medleyCount >= 3 || undefined}><strong>{result.medleyCount}</strong> 合奏</span>}
        <span><strong>{result.fiveCostCount}</strong> 五费</span>
        <span>补 <strong>{result.missingCount}</strong> 张</span>
      </div>
      <div className="smeech-result-links">
        {result.matchedGuides.map(guide => <a key={guide.href} href={guide.href} data-medley={guide.medley107}>
          {guide.title} <ArrowUpRight size={13} aria-hidden />
        </a>)}
        <a className="smeech-editor-link" href={editor}
          onClick={() => trackToolAction({ action: "editor_import_combo", surface: "combos" })}>
          编辑器 <ArrowUpRight size={13} aria-hidden />
        </a>
      </div>
    </header>
    <div className="smeech-roster">
      {groups.filter(group => group.ids.length > 0).map(group => <div className="smeech-role" key={group.role} data-role={group.role}>
        <span className="smeech-role-label">{group.label}</span>
        <ul className="smeech-roster-units" aria-label={group.label}>
          {group.ids.map(id => {
            const unit = unitMap.get(id)!;
            const label = unitLabel(unit);
            const owned = hand.has(id);
            const medley = members.has(id);
            return <li key={id} className={`smeech-piece cost-${unit.cost}`} title={`${unit.name} · ${unit.cost} 费${medley ? " · 合奏" : ""}`}>
              <span className="smeech-piece-frame">
                <Avatar unit={unit} size={62} />
                {medley && <i className="smeech-prism" aria-label="合奏" role="img" />}
                <span className="smeech-piece-status" data-owned={owned || undefined} role="img" aria-label={owned ? "已有" : "需补"}>
                  {owned ? <Check size={11} aria-hidden /> : <Plus size={11} aria-hidden />}
                </span>
              </span>
              <span className="smeech-piece-name">{label.base}{label.form && <small>{label.form}</small>}</span>
            </li>;
          })}
        </ul>
      </div>)}
    </div>
    <ul className="smeech-result-traits" aria-label="激活羁绊">
      {[...result.activeTraits].sort((a, b) => Number(b.id === "collab") - Number(a.id === "collab") || b.emblemCount - a.emblemCount)
        .map(trait => <li key={trait.id} data-medley={trait.id === "collab" || undefined} data-emblem={!!trait.emblemCount || undefined}
          title={trait.emblemCount ? `含 ${trait.emblemCount} 个纹章` : undefined}>
          <b>{trait.count}</b> {traitMap.get(trait.id)?.name ?? trait.id}
          {!!trait.emblemCount && <small> · 纹章{trait.emblemCount > 1 ? ` ×${trait.emblemCount}` : ""}</small>}
        </li>)}
    </ul>
  </article>;
}

export function SmeechPlanner({ initial, guides, active }: { initial: SmeechInput; guides: readonly SmeechGuideBoard[]; active: boolean }) {
  const [input, setInput] = useState(initial);
  const [handQuery, setHandQuery] = useState("");
  const [groupQuery, setGroupQuery] = useState("");
  const [groupOpen, setGroupOpen] = useState(false);
  const results = useMemo(() => solveSmeech(input, guides), [input, guides]);
  const from = smeechPlannerPath(input);
  useEffect(() => {
    if (active && window.location.pathname + window.location.search !== from) {
      window.history.replaceState(window.history.state, "", from);
    }
  }, [active, from]);

  const population = input.crown ? 10 : 9;
  const hand = new Set(input.handUnitIds);
  const unlocks = new Set(input.unlockedUnitIds);
  const group = catalog.groups.find(group => group.number === input.medleyGroup);
  const members = new Set(group?.unitIds);
  const handFull = hand.size >= population;
  const heldNames = new Set(input.handUnitIds.map(id => unitMap.get(id)?.nameEn));
  const handMatches = candidates.filter(unit => (!lockedIds.has(unit.id) || unlocks.has(unit.id)) &&
    names.get(unit.id)?.some(name => name.includes(handQuery.trim().toLowerCase())));
  const cleanedGroup = groupQuery.trim().toLowerCase();
  const groupNumber = /^(?:#|第\s*|组合\s*)?(\d+)\s*组?$/.exec(cleanedGroup);
  const groupMatches = catalog.groups.filter(group => groupNumber ? group.number === Number(groupNumber[1]) :
    cleanedGroup.split(/[\s,，、]+/).every(term => group.unitIds.some(id => names.get(id)?.some(name => name.includes(term)))));
  const emblemCounts = new Map<string, number>();
  for (const id of input.emblems) emblemCounts.set(id, (emblemCounts.get(id) ?? 0) + 1);
  const emblemLabel = [...emblemCounts].map(([id, count]) => `${traitMap.get(id)?.name ?? id}转 ×${count}`).join(" · ");

  function selectGroup(number?: number) {
    setInput(old => ({ ...old, medleyGroup: number, requireMedley3: true }));
    setGroupOpen(false);
  }
  function toggleHand(id: string) {
    setInput(old => {
      if (old.handUnitIds.includes(id)) return { ...old, handUnitIds: old.handUnitIds.filter(unit => unit !== id) };
      return { ...old, handUnitIds: [...old.handUnitIds, id] };
    });
    setHandQuery("");
  }
  function cannotAdd(unit: Unit) {
    return !hand.has(unit.id) && (handFull || heldNames.has(unit.nameEn));
  }
  function addEmblem(id: string) {
    setInput(old => old.emblems.length < 3 ? { ...old, emblems: [...old.emblems, id] } : old);
  }
  function removeEmblem(id: string) {
    setInput(old => ({ ...old, emblems: old.emblems.filter((value, i) => value !== id || i !== old.emblems.lastIndexOf(id)) }));
  }

  return <>
    <section className="smeech-tray" aria-label="史密奇手牌与条件">
      <div className="smeech-tray-main">
        <div className="smeech-hand" role="group" aria-label={`手牌 ${hand.size}/${population}`}>
          {input.handUnitIds.map(id => {
            const unit = unitMap.get(id)!;
            return <button key={id} type="button" className={`smeech-hand-chip cost-${unit.cost}`}
              aria-label={`移除${unit.name}`} onClick={() => toggleHand(id)}>
              <Avatar unit={unit} size={25} />{unitLabel(unit).base}{members.has(id) && <i className="smeech-prism" aria-hidden />}
              <X size={13} aria-hidden />
            </button>;
          })}
          <TrayPopover label="手牌托盘" align="start" onOpenChange={open => { if (!open) setHandQuery(""); }}
            trigger={<><Plus size={15} aria-hidden /> 手牌{handFull && <small>{hand.size}/{population}</small>}</>}>
            <TraySearch label="搜棋子或外号" value={handQuery} onChange={setHandQuery} onSubmit={() => {
              if (handMatches.length === 1 && !cannotAdd(handMatches[0])) toggleHand(handMatches[0].id);
            }} />
            <div className="smeech-popover-scroll">
              {costs.map(cost => {
                const pool = handMatches.filter(unit => unit.cost === cost);
                return pool.length > 0 && <div key={cost} className={`smeech-unit-cost cost-${cost}`}>
                  <b>{cost} 费</b>
                  <div className="smeech-picker-grid">{pool.map(unit => <button key={unit.id} type="button" className="smeech-picker-unit"
                    disabled={cannotAdd(unit)} aria-pressed={hand.has(unit.id)} onClick={() => toggleHand(unit.id)}>
                    <Avatar unit={unit} size={33} /> <span>{unit.name}</span>
                  </button>)}</div>
                </div>;
              })}
              {!handMatches.length && <p className="smeech-popover-empty">没有匹配的可用棋子</p>}
            </div>
          </TrayPopover>
        </div>
        <div className="smeech-controls" role="group" aria-label="解锁条件">
          <TrayPopover label="选择合奏组" open={groupOpen} onOpenChange={open => { setGroupOpen(open); if (!open) setGroupQuery(""); }}
            trigger={<>{group && <i className="smeech-prism" aria-hidden />}合奏{group && ` · 第 ${group.number} 组`} <ChevronDown size={14} aria-hidden /></>}>
            <TraySearch label="搜组号或合奏成员" value={groupQuery} onChange={setGroupQuery}
              onSubmit={() => { if (groupMatches.length === 1) selectGroup(groupMatches[0].number); }} />
            <div className="smeech-popover-scroll smeech-group-options">
              {group && <button type="button" onClick={() => selectGroup()}>清除合奏</button>}
              {groupMatches.map(option => <button key={option.number} type="button" aria-pressed={group?.number === option.number}
                onClick={() => selectGroup(option.number)}>
                <b>第 {option.number} 组</b><span>{option.unitIds.map(id => unitMap.get(id)?.name ?? id).join("、")}</span>
              </button>)}
              {!groupMatches.length && <p className="smeech-popover-empty">没有匹配的合奏组</p>}
            </div>
          </TrayPopover>
          <TrayPopover label="选择纹章" trigger={<>{emblemLabel || "纹章"}{emblemLabel && " ·"} <Plus size={14} aria-hidden /></>}>
            <div className="smeech-emblem-summary">
              <strong>纹章 <small>{input.emblems.length}/3</small></strong>
              {[...emblemCounts].map(([id, count]) => <button key={id} type="button" aria-label={`移除一个${traitMap.get(id)?.name}纹章`}
                onClick={() => removeEmblem(id)}>{traitMap.get(id)?.name} ×{count} <X size={13} aria-hidden /></button>)}
            </div>
            <div className="smeech-picker-grid smeech-popover-scroll">
              {smeechEmblemIds.map(id => {
                const item = itemMap.get(emblemItemId(id));
                return <button key={id} type="button" className="smeech-picker-unit" title={item?.name}
                  disabled={input.emblems.length >= 3} data-picked={(emblemCounts.get(id) ?? 0) > 0 || undefined} onClick={() => addEmblem(id)}>
                  <ItemIcon item={item} size={28} /><span>{traitMap.get(id)?.name}</span>
                </button>;
              })}
            </div>
          </TrayPopover>
          <button type="button" className="smeech-control smeech-priority" aria-pressed={input.preferFourCost}
            onClick={() => setInput(old => ({ ...old, preferFourCost: !old.preferFourCost }))}>
            <i aria-hidden />4 费优先
          </button>
          <TrayPopover label="更多解锁条件" trigger={<>更多 <ChevronDown size={14} aria-hidden /></>}>
            <label className="smeech-checkbox">
              <input type="checkbox" checked={input.crown} disabled={input.crown && hand.size > 9}
                onChange={event => { const crown = event.target.checked; setInput(old => ({ ...old, crown })); }} />
              冠冕 +1 人口
            </label>
            <fieldset className="smeech-unlocks">
              <legend>已解锁的弈子</legend>
              <div className="smeech-picker-grid smeech-popover-scroll">{locked.map(unit => <button key={unit.id} type="button"
                className={`smeech-picker-unit cost-${unit.cost}`} aria-pressed={unlocks.has(unit.id)} disabled={hand.has(unit.id)}
                onClick={() => setInput(old => ({ ...old, unlockedUnitIds: unlocks.has(unit.id) ?
                  old.unlockedUnitIds.filter(id => id !== unit.id) : [...old.unlockedUnitIds, unit.id] }))}>
                <Avatar unit={unit} size={33} /><span>{unit.name}</span>
              </button>)}</div>
            </fieldset>
          </TrayPopover>
          <button type="button" className="smeech-control smeech-clear" onClick={() => setInput(defaultSmeechInput)}>清空</button>
        </div>
      </div>
      {group && <div className="smeech-medley-strip">
        <strong><i className="smeech-prism" aria-hidden />第 {group.number} 组</strong>
        <div className="smeech-medley-units">
          {group.unitIds.map(id => {
            const unit = unitMap.get(id)!;
            const owned = hand.has(id);
            return <button key={id} type="button" className={`smeech-medley-unit cost-${unit.cost}`}
              aria-label={owned ? `移出手牌：${unit.name}` : `加入手牌：${unit.name}`}
              aria-pressed={owned} disabled={cannotAdd(unit)} onClick={() => {
                if (!owned && lockedIds.has(id) && !unlocks.has(id)) {
                  setInput(old => ({ ...old, handUnitIds: [...old.handUnitIds, id], unlockedUnitIds: [...old.unlockedUnitIds, id] }));
                } else toggleHand(id);
              }}>
              <Avatar unit={unit} size={25} /><span>{unitLabel(unit).base}</span>
            </button>;
          })}
        </div>
        <div className="smeech-medley-actions">
          <label className="smeech-checkbox">
            <input type="checkbox" checked={input.requireMedley3}
              onChange={event => { const requireMedley3 = event.target.checked; setInput(old => ({ ...old, requireMedley3 })); }} />
            保 3 合奏
          </label>
          <a href={`/traits/medley?group=${group.number}`}>合奏详情 <ArrowUpRight size={13} aria-hidden /></a>
        </div>
      </div>}
    </section>
    {!results.length ? <section className="combos-empty smeech-empty" role="status">
      <h2>暂无 9 羁绊方案</h2>
      <p>{group && input.requireMedley3 ? "可取消保 3 合奏、移除手牌或添加纹章。" : "可移除手牌、添加纹章或开启冠冕。"}</p>
    </section> : <section className="smeech-solutions" aria-label="史密奇解锁方案">
      {(!results[0].tanks.length || !results[0].carries.length) &&
        <p className="smeech-role-note" role="status">已保留解锁条件，部分主坦或主 C 位需自行替换。</p>}
      {results.map((result, index) => <SmeechResult key={result.unitIds.join(".")} result={result}
        best={index === 0} hand={hand} members={members} from={from} />)}
    </section>}
  </>;
}
