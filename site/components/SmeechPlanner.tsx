"use client";

import { smallPortrait } from "@/domain/small-portrait.mjs";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Image from "next/image";
import { Select } from "@base-ui/react/select";
import { ArrowUpRight, Check, ChevronDown, ChevronRight, Search, X } from "lucide-react";
import { itemMap, season, traitMap, unitLabel, unitMap } from "@/data";
import catalog from "@/data/medley-groups.json";
import { emblemItemId } from "@/domain/links";
import { isSmeechCandidate, medleyHandPath } from "@/domain/smeech-links";
import {
  defaultSmeechInput, smeechEmblemIds, smeechPlannerPath, solveSmeech,
  type SmeechBoard, type SmeechGuideBoard, type SmeechInput,
} from "@/domain/smeech-solver";
import type { Unit } from "@/domain/types";
import { hasUnlockCondition, unlockText } from "@/domain/unlocks";
import { unitSearchNames } from "@/domain/unit-search.mjs";
import { trackToolAction } from "@/lib/analytics";
import { ItemIcon } from "./ItemIcon";

const candidates = season.units.filter(isSmeechCandidate);
const locked = candidates.filter(hasUnlockCondition);
const lockedIds = new Set(locked.map(unit => unit.id));
const names = new Map(candidates.map(unit => [unit.id, unitSearchNames(unit).map(name => name.toLowerCase())]));
const costs = [1, 2, 3, 4, 5];
const medleyGroups = catalog.groups.map(({ number, unitIds }) => ({
  number,
  unitIds,
  units: unitIds.flatMap(id => unitMap.get(id) ?? []),
}));

function Avatar({ unit, size }: { unit: Unit; size: number }) {
  return <Image className="smeech-avatar" src={smallPortrait(unit.image)} alt="" width={size} height={size} unoptimized />;
}

function MedleyGroupPicker({ selected, onSelect }: { selected?: number; onSelect: (number?: number) => void }) {
  return <Select.Root value={selected ?? null} onValueChange={value => onSelect(value ?? undefined)}>
    <Select.Trigger className="smeech-medley-select" aria-label={selected ? `合奏组：第 ${selected} 组` : "选择合奏组"}>
      {selected ? `第 ${selected} 组` : "选择合奏组"} <ChevronDown size={14} aria-hidden />
    </Select.Trigger>
    <Select.Portal>
      <Select.Positioner align="start" alignItemWithTrigger={false} sideOffset={5} collisionPadding={8}
        className="smeech-medley-positioner">
        <Select.Popup className="smeech-medley-popup">
          <Select.Item value={null} className="smeech-medley-option smeech-medley-unset">
            <Select.ItemText>不指定组</Select.ItemText>
            <Select.ItemIndicator><Check size={15} aria-hidden /></Select.ItemIndicator>
          </Select.Item>
          {medleyGroups.map(({ number, units }) => <Select.Item key={number} value={number} label={String(number)} className="smeech-medley-option">
            <Select.ItemText className="smeech-medley-option-label">
              <span className="smeech-medley-number">第 {number} 组</span>
              <span className="smeech-medley-option-units">
                {units.map(unit => <span key={unit.id} className={`smeech-medley-option-unit cost-${unit.cost}`}>
                  <Avatar unit={unit} size={26} /><span>{unit.name}</span>
                </span>)}
              </span>
            </Select.ItemText>
            <Select.ItemIndicator><Check size={15} aria-hidden /></Select.ItemIndicator>
          </Select.Item>)}
        </Select.Popup>
      </Select.Positioner>
    </Select.Portal>
  </Select.Root>;
}

function PlannerSwitch({ pressed, onClick, children, medley, disabled }: {
  pressed: boolean; onClick: () => void; children: ReactNode; medley?: boolean; disabled?: boolean;
}) {
  return <button type="button" className="smeech-switch" aria-pressed={pressed} data-medley={medley} disabled={disabled} onClick={onClick}>
    <span className="smeech-switch-track" aria-hidden />{children}
  </button>;
}

function SmeechResult({ result, best, hand, members, from, medleyHref }: {
  result: SmeechBoard; best: boolean; hand: ReadonlySet<string>; members: ReadonlySet<string>; from: string; medleyHref?: string;
}) {
  const [tank] = result.tanks;
  const [carry] = result.carries;
  const roster = [tank, carry, ...result.unitIds.filter(id => id !== tank && id !== carry)].filter(Boolean);
  const editor = "/editor?" + new URLSearchParams({ combo: result.unitIds.join("."), from, plan: "1" });
  return <article className="smeech-result" data-best={best || undefined} data-crown={roster.length === 10 || undefined}>
    <header className="smeech-result-head">
      <div className="smeech-stats">
        <strong>{result.activeTraits.length} 羁绊</strong>
        {medleyHref && <a href={medleyHref} title="合奏详情">{result.medleyCount} 合奏</a>}
        <span data-cheap={result.fiveCostCount === 0 || undefined}>{result.fiveCostCount} 五费</span>
        <span>补 {result.missingCount} 张</span>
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
    <ul className="smeech-roster" aria-label="方案棋子">
      {roster.map(id => {
        const unit = unitMap.get(id)!;
        const isTank = id === tank;
        const isCarry = id === carry;
        const owned = hand.has(id);
        const medley = members.has(id);
        return <li key={id} className={`smeech-piece cost-${unit.cost}`} data-owned={owned || undefined}
          title={`${unit.name} · ${unit.cost} 费 · ${owned ? "已有" : "需补"}${medley ? " · 合奏" : ""}`}>
          <span className="smeech-piece-frame">
            <Avatar unit={unit} size={62} />
            {medley && <i className="smeech-medley-dot" aria-label="合奏" role="img" />}
          </span>
          <span className="smeech-piece-name">{unit.name}</span>
          {(isTank || isCarry) && <span className="smeech-piece-role" data-tank={isTank || undefined}>{isTank ? "主坦" : "主C"}</span>}
        </li>;
      })}
    </ul>
    <ul className="smeech-result-traits" aria-label="激活羁绊" tabIndex={0}>
      {[...result.activeTraits].sort((a, b) => Number(b.id === "collab") - Number(a.id === "collab") || b.emblemCount - a.emblemCount)
        .map(trait => <li key={trait.id} data-medley={trait.id === "collab" || undefined} data-emblem={!!trait.emblemCount || undefined}
          title={trait.emblemCount ? `含 ${trait.emblemCount} 个纹章` : undefined}>
          <b>{trait.count}</b> {traitMap.get(trait.id)?.name ?? trait.id}{trait.emblemCount > 0 ? "(转)" : ""}
        </li>)}
    </ul>
  </article>;
}

export function SmeechPlanner({ initial, guides }: { initial: SmeechInput; guides: readonly SmeechGuideBoard[] }) {
  const [input, setInput] = useState(initial);
  const [query, setQuery] = useState("");
  const [shelfOpen, setShelfOpen] = useState(false);
  const [medleyOpen, setMedleyOpen] = useState(initial.medleyGroup !== undefined);
  const searchInput = useRef<HTMLInputElement>(null);
  const searchResults = useRef<HTMLDivElement>(null);
  const results = useMemo(() => solveSmeech(input, guides), [input, guides]);
  const from = smeechPlannerPath(input);
  useEffect(() => {
    if (window.location.pathname + window.location.search !== from) {
      window.history.replaceState(window.history.state, "", from);
    }
  }, [from]);

  const population = input.crown ? 10 : 9;
  const hand = new Set(input.handUnitIds);
  const unlocks = new Set(input.unlockedUnitIds);
  const group = medleyGroups.find(group => group.number === input.medleyGroup);
  const members = new Set(group?.unitIds);
  const medleyHref = group ? medleyHandPath(group, input.handUnitIds, "details") : undefined;
  const available = candidates.filter(unit => !lockedIds.has(unit.id) || unlocks.has(unit.id));
  const needle = query.trim().toLowerCase();
  const matches = needle ? available.filter(unit => names.get(unit.id)?.some(name => name.includes(needle))).slice(0, 8) : [];
  const lockedMatches = needle ? locked.filter(unit => !unlocks.has(unit.id) &&
    names.get(unit.id)?.some(name => name.includes(needle))).slice(0, 4) : [];
  const heldNames = new Set(input.handUnitIds.map(id => unitMap.get(id)?.nameEn));
  const emblemCounts = new Map<string, number>();
  for (const id of input.emblems) emblemCounts.set(id, (emblemCounts.get(id) ?? 0) + 1);
  const selectedEmblems = [...emblemCounts].map(([id, count]) => ({ id, count, name: traitMap.get(id)?.name ?? id }));

  function cannotAdd(unit: Unit) {
    return !hand.has(unit.id) && (hand.size >= population || heldNames.has(unit.nameEn));
  }
  function toggleHand(unit: Unit) {
    setInput(old => {
      if (old.handUnitIds.includes(unit.id)) return { ...old, handUnitIds: old.handUnitIds.filter(id => id !== unit.id) };
      if (old.handUnitIds.length >= population || old.handUnitIds.some(id => unitMap.get(id)?.nameEn === unit.nameEn)) return old;
      const unlockedUnitIds = lockedIds.has(unit.id) && !old.unlockedUnitIds.includes(unit.id) ?
        [...old.unlockedUnitIds, unit.id] : old.unlockedUnitIds;
      return { ...old, handUnitIds: [...old.handUnitIds, unit.id], unlockedUnitIds };
    });
  }
  function pickSearchUnit(unit: Unit) {
    toggleHand(unit);
    setQuery("");
    searchInput.current?.focus();
  }
  function selectGroup(number?: number) {
    setInput(old => ({ ...old, medleyGroup: number, requireMedley3: true }));
  }
  function clear() {
    setInput(defaultSmeechInput);
    setQuery("");
    setMedleyOpen(false);
    setShelfOpen(false);
  }

  return <>
    <section className="smeech-tray" aria-label="史密奇手牌与条件">
      <div className="smeech-hand-row">
        <label className="smeech-search">
          <Search size={16} aria-hidden />
          <input ref={searchInput} type="search" aria-label="搜棋子加手牌" placeholder="搜棋子加手牌" value={query}
            onChange={event => setQuery(event.target.value)} onKeyDown={event => {
              if (event.key === "Escape") setQuery("");
              if (event.key === "ArrowDown" && (matches.length || lockedMatches.length)) {
                event.preventDefault();
                searchResults.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
              }
              if (event.key === "Enter" && matches.length === 1 && !cannotAdd(matches[0])) pickSearchUnit(matches[0]);
            }} />
        </label>
        <div className="smeech-hand" role="group" aria-label={`手牌 ${hand.size}/${population}`}>
          {input.handUnitIds.map(id => {
            const unit = unitMap.get(id)!;
            return <button key={id} type="button" className={`smeech-hand-chip cost-${unit.cost}`}
              aria-label={`移除${unit.name}`} onClick={() => toggleHand(unit)}>
              <Avatar unit={unit} size={25} />{unitLabel(unit).base}{members.has(id) && <i className="smeech-medley-dot" aria-hidden />}
              <X size={13} aria-hidden />
            </button>;
          })}
        </div>
        <button type="button" className="smeech-shelf-toggle" aria-expanded={shelfOpen} aria-controls="smeech-shelf"
          onClick={() => setShelfOpen(open => !open)}>
          {shelfOpen ? "收起棋子架" : "展开棋子架"} <ChevronDown size={14} aria-hidden />
        </button>
      </div>

      {needle && <div ref={searchResults} className="smeech-search-results" aria-label="手牌搜索建议" onKeyDown={event => {
        if (event.key === "Escape") { setQuery(""); searchInput.current?.focus(); }
      }}>
        {matches.map(unit => <button key={unit.id} type="button" className={`smeech-hand-chip cost-${unit.cost}`}
          aria-pressed={hand.has(unit.id)} disabled={cannotAdd(unit)} onClick={() => pickSearchUnit(unit)}>
          <Avatar unit={unit} size={25} />{unit.name}
        </button>)}
        {lockedMatches.map(unit => <div key={unit.id} className="smeech-locked-match">
          <span><strong>{unit.name}</strong>　{unlockText(unit)}</span>
          <button type="button" className="btn sm secondary" disabled={cannotAdd(unit)}
            onClick={() => pickSearchUnit(unit)}>我已解锁，加入手牌</button>
        </div>)}
        {!matches.length && !lockedMatches.length && <span role="status">无匹配棋子</span>}
      </div>}

      {shelfOpen && <div id="smeech-shelf" className="smeech-shelf" aria-label="棋子架">
        {costs.map(cost => {
          const pool = available.filter(unit => unit.cost === cost);
          return <div key={cost} className={`smeech-unit-cost cost-${cost}`}>
            <b>{cost} 费</b>
            <div className="smeech-picker-grid">{pool.map(unit => <button key={unit.id} type="button" className="smeech-picker-unit"
              disabled={cannotAdd(unit)} aria-pressed={hand.has(unit.id)} onClick={() => toggleHand(unit)}>
              <Avatar unit={unit} size={32} /><span>{unit.name}</span>
            </button>)}</div>
          </div>;
        })}
      </div>}

      <div className="smeech-controls" role="group" aria-label="解锁条件">
        <PlannerSwitch pressed={input.crown} disabled={input.crown && hand.size > 9}
          onClick={() => setInput(old => ({ ...old, crown: !old.crown }))}>冠冕 <small>+1人口</small></PlannerSwitch>
        <PlannerSwitch pressed={medleyOpen} medley onClick={() => {
          if (medleyOpen) selectGroup();
          setMedleyOpen(!medleyOpen);
        }}>合奏 <small>{group ? `第 ${group.number} 组` : "选组"}</small></PlannerSwitch>
        <PlannerSwitch pressed={input.preferFourCost}
          onClick={() => setInput(old => ({ ...old, preferFourCost: !old.preferFourCost }))}>4费优先</PlannerSwitch>
        {group && <PlannerSwitch pressed={input.requireMedley3} medley
          onClick={() => setInput(old => ({ ...old, requireMedley3: !old.requireMedley3 }))}>保 3 合奏</PlannerSwitch>}
        <button type="button" className="smeech-clear" onClick={clear}>清空</button>
      </div>

      {medleyOpen && <div className="smeech-medley-strip">
        <MedleyGroupPicker selected={group?.number} onSelect={selectGroup} />
        {group && <div className="smeech-medley-units">
          {group.units.map(unit => {
            const id = unit.id;
            const owned = hand.has(id);
            return <button key={id} type="button" className={`smeech-medley-unit cost-${unit.cost}`}
              aria-label={owned ? `移出手牌：${unit.name}` : `加入手牌：${unit.name}`}
              aria-pressed={owned} disabled={cannotAdd(unit)} onClick={() => toggleHand(unit)}>
              <Avatar unit={unit} size={23} /><span>{unitLabel(unit).base}</span>
            </button>;
          })}
        </div>}
        {medleyHref && <a href={medleyHref}>合奏详情 <ArrowUpRight size={13} aria-hidden /></a>}
      </div>}

      <div className="smeech-folds">
        <details>
          <summary>
            <ChevronRight size={14} aria-hidden />已有纹章
            <span className="smeech-fold-summary">{selectedEmblems.map(emblem => <span className="smeech-emblem-tag" key={emblem.id}>
              {emblem.name}转 ×{emblem.count}
            </span>)}</span>
          </summary>
          <div className="smeech-fold-body">
            <div className="smeech-emblem-count">
              <span>{input.emblems.length}/3</span>
              {selectedEmblems.map(emblem => <button key={emblem.id} type="button" className="smeech-emblem-tag"
                aria-label={`移除一个${emblem.name}纹章`} onClick={() => setInput(old => {
                  const index = old.emblems.lastIndexOf(emblem.id);
                  return { ...old, emblems: old.emblems.filter((_, i) => i !== index) };
                })}>{emblem.name}转 ×{emblem.count} <X size={12} aria-hidden /></button>)}
            </div>
            <div className="smeech-picker-grid">{smeechEmblemIds.map(id => {
              const item = itemMap.get(emblemItemId(id));
              return <button key={id} type="button" className="smeech-picker-unit" title={item?.name}
                disabled={input.emblems.length >= 3} data-picked={emblemCounts.has(id) || undefined}
                onClick={() => setInput(old => ({ ...old, emblems: [...old.emblems, id].slice(0, 3) }))}>
                <ItemIcon item={item} size={28} /><span>{traitMap.get(id)?.name}</span>
              </button>;
            })}</div>
          </div>
        </details>
        <details>
          <summary>
            <ChevronRight size={14} aria-hidden />已解锁的弈子
            {unlocks.size > 0 && <span className="smeech-fold-summary">{unlocks.size} 名</span>}
          </summary>
          <div className="smeech-fold-body smeech-picker-grid">{locked.map(unit => <label key={unit.id}
            className={`smeech-unlock-unit cost-${unit.cost}`}>
            <input type="checkbox" checked={unlocks.has(unit.id)} disabled={hand.has(unit.id)}
              onChange={event => {
                const unlocked = event.target.checked;
                setInput(old => ({ ...old, unlockedUnitIds: unlocked ? [...old.unlockedUnitIds, unit.id] :
                  old.unlockedUnitIds.filter(id => id !== unit.id) }));
              }} />
            <Avatar unit={unit} size={32} /><span>{unit.name}</span>
          </label>)}</div>
        </details>
      </div>
    </section>

    <section className="smeech-solutions" aria-label="史密奇解锁方案">
      <strong className="smeech-count" aria-live="polite">{results.length} 套</strong>
      {!results.length && <p className="smeech-empty">暂无 9 羁绊方案</p>}
      {results.length > 0 && (!results[0].tanks.length || !results[0].carries.length) &&
        <p className="smeech-role-note" role="status">
          缺{[!results[0].tanks.length && "4 费主坦", !results[0].carries.length && "主C"].filter(Boolean).join("、")}
        </p>}
      {results.map((result, index) => <SmeechResult key={result.unitIds.join(".")} result={result}
        best={index === 0} hand={hand} members={members} from={from} medleyHref={medleyHref} />)}
    </section>
  </>;
}
