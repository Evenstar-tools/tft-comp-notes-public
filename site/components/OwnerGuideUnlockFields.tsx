"use client";

import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Plus, X } from "lucide-react";
import { useState } from "react";
import catalog from "@/data/medley-groups.json";
import { unitMap } from "@/data";
import { checkGuideUnlock, completeSmeechLineup, guideUnlockTarget, type GuideUnlockExample, type GuideUnlockLineup } from "@/domain/guide-unlock-example";
import type { Unit } from "@/domain/types";
import { OwnerGuideRosterPicker } from "./OwnerGuideRosterPicker";

function move<T>(rows: T[], index: number, step: number) {
  const next = [...rows];
  [next[index], next[index + step]] = [next[index + step], next[index]];
  return next;
}

export function OwnerGuideUnlockFields({ value, units, pending, change }: {
  value?: GuideUnlockExample | null;
  units: Unit[];
  pending?: { content: GuideUnlockExample | null };
  change: (value: GuideUnlockExample | null) => void;
}) {
  const [selectedIndex, select] = useState(0);
  const [medley, setMedley] = useState("");
  const [picker, setPicker] = useState(false);
  const [message, setMessage] = useState("");
  const rows = value?.lineups ?? [];
  const index = Math.min(selectedIndex, rows.length - 1);
  const selected = rows[index];
  const target = guideUnlockTarget(value?.title ?? "", units);
  function setRows(lineups: GuideUnlockLineup[]) {
    change({ title: value?.title ?? "解锁示例", lineups });
  }
  function insert(row: GuideUnlockLineup, position: number) {
    setRows([...rows.slice(0, position), row, ...rows.slice(position)]);
    select(position);
    setMessage("");
  }
  function update(row: GuideUnlockLineup) {
    setRows(rows.map((entry, i) => i === index ? row : entry));
    setMessage("");
  }
  const exampleActions = pending && <div className="owner-guide-pending">
    <p>线上解锁组别与仓库更新有冲突。</p>
    <button type="button" onClick={() => change(pending.content)}>载入待核对组别</button>
  </div>;
  if (!value) return <>{exampleActions}<button type="button" onClick={() => insert({ label: "组别 1", unitIds: [] }, 0)}>新建解锁示例</button></>;
  const group = catalog.groups.find(entry => String(entry.number) === medley);
  return <div className="owner-guide-fields">
    {exampleActions}
    <label>解锁示例标题<input value={value.title} maxLength={120} onChange={event => change({ ...value, title: event.target.value })} /></label>
    <div className="owner-guide-row">
      <label>合奏组<select aria-label="合奏组" value={medley} onChange={event => setMedley(event.target.value)}>
        <option value="">选择合奏组</option>
        {catalog.groups.map(({ number, unitIds }) => <option key={number} value={number}>
          第 {number} 组 · {unitIds.map(id => unitMap.get(id)?.name ?? id).join("、")}
        </option>)}
      </select></label>
      <button type="button" disabled={!group || rows.length >= 32} onClick={() => group &&
        insert({ label: `合奏第 ${group.number} 组`, unitIds: group.unitIds, medleyGroup: group.number }, index + 1)}>从合奏组合插入</button>
    </div>
    <ol className="owner-guide-list" aria-label="解锁组别列表">
      {rows.map((row, i) => {
        const check = checkGuideUnlock(target, row, units);
        return <li key={i} data-active={i === index || undefined}>
          <button type="button" aria-pressed={i === index} onClick={() => { select(i); setPicker(false); setMessage(""); }}>
            {row.label || "未命名组别"}{check && <small data-unlock-status={check.satisfied ? "pass" : "missing"}>{check.message}</small>}
          </button>
          <button type="button" aria-label={`上移第 ${i + 1} 组`} disabled={i === 0} onClick={() => { setRows(move(rows, i, -1)); select(i - 1); }}><ArrowUp size={14} /></button>
          <button type="button" aria-label={`下移第 ${i + 1} 组`} disabled={i === rows.length - 1} onClick={() => { setRows(move(rows, i, 1)); select(i + 1); }}><ArrowDown size={14} /></button>
          <button type="button" aria-label={`删除第 ${i + 1} 组`} onClick={() => { setRows(rows.filter((_, j) => j !== i)); select(Math.max(0, i - 1)); }}><X size={14} /></button>
        </li>;
      })}
    </ol>
    <div className="owner-guide-actions">
      <button type="button" disabled={rows.length >= 32} onClick={() => insert({ label: `组别 ${rows.length + 1}`, unitIds: [] }, rows.length)}><Plus size={14} />新增组别</button>
      {selected && <button type="button" disabled={rows.length >= 32} onClick={() => insert({ label: `组别 ${rows.length + 1}`, unitIds: [] }, index)}>在选中组前插入</button>}
      <button type="button" className="owner-guide-remove" onClick={() => change(null)}>移除解锁示例</button>
    </div>
    {selected && <div className="owner-guide-selected">
      <div className="owner-guide-row">
        <label>组别名称<input maxLength={80} value={selected.label} onChange={event => update({ ...selected, label: event.target.value })} /></label>
        <button type="button" aria-expanded={picker} onClick={() => setPicker(!picker)}>{picker ? "收起棋子选择" : "添加棋子"}</button>
      </div>
      {picker && <OwnerGuideRosterPicker selected={selected.unitIds} add={id => {
        if (selected.unitIds.length < 28) update({ ...selected, unitIds: [...selected.unitIds, id] });
      }} />}
      {target?.id === "smeech" && <div className="owner-guide-row">
        <label>本组校验口径<select aria-label="本组校验口径" value={selected.medleyGroup ?? ""} onChange={event => update({ ...selected,
          medleyGroup: event.target.value ? Number(event.target.value) : undefined })}>
          <option value="">自动匹配合奏组</option>
          {catalog.groups.map(({ number }) => <option key={number} value={number}>合奏第 {number} 组</option>)}
        </select></label>
        <button type="button" onClick={() => {
          const result = completeSmeechLineup(selected);
          if (result) update(result);
          else setMessage("规划器找不到保留当前棋子的方案，请检查或移除部分棋子");
        }}>按规划器补全</button>
      </div>}
      {message && <small role="status">{message}</small>}
      <ol className="owner-guide-roster" aria-label="组内棋子顺序">
        {selected.unitIds.map((id, i) => {
          const unit = units.find(unit => unit.id === id);
          const name = unit?.name ?? id;
          return <li key={id}>
            {unit && <img src={unit.image} width={36} height={36} alt={name} title={name} />}
            <div>
              <button type="button" aria-label={`左移${name}`} disabled={i === 0} onClick={() => update({ ...selected, unitIds: move(selected.unitIds, i, -1) })}><ArrowLeft size={12} /></button>
              <button type="button" aria-label={`右移${name}`} disabled={i === selected.unitIds.length - 1} onClick={() => update({ ...selected, unitIds: move(selected.unitIds, i, 1) })}><ArrowRight size={12} /></button>
              <button type="button" aria-label={`移除${name}`} onClick={() => update({ ...selected, unitIds: selected.unitIds.filter(unitId => unitId !== id) })}><X size={12} /></button>
            </div>
          </li>;
        })}
      </ol>
    </div>}
  </div>;
}
