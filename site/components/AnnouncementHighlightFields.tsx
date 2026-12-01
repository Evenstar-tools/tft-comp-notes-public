"use client";

import { X } from "lucide-react";
import { useRef, useState } from "react";
import type { AnnouncementFields } from "@/domain/owner-content";
import { RecommendationSort, SortHandle } from "./RecommendationSort";

type Rows = AnnouncementFields["highlights"];

export function AnnouncementHighlightFields({ id, rows, onChange }: { id: string; rows: Rows; onChange: (rows: Rows) => void }) {
  const [keys, setKeys] = useState(() => rows.map((_, index) => String(index)));
  const nextKey = useRef(rows.length);
  const list = useRef<HTMLFormElement>(null);

  function move(from: string, to?: string) {
    const start = keys.indexOf(from);
    const end = to === undefined ? -1 : keys.indexOf(to);
    if (start < 0 || end < 0 || start === end) return false;
    const order = keys.map((_, index) => index);
    order.splice(start, 1);
    order.splice(end, 0, start);
    setKeys(order.map(index => keys[index]));
    onChange(order.map(index => rows[index]));
  }

  function add() {
    if (rows.length >= 32) return;
    setKeys([...keys, String(nextKey.current++)]);
    onChange([...rows, { label: "", text: "" }]);
    requestAnimationFrame(() => [...list.current?.querySelectorAll("input") ?? []].at(-1)?.focus());
  }

  return <form id={id} ref={list} onSubmit={event => { event.preventDefault(); add(); }}>
    <RecommendationSort className="announcement-highlight-list" label="更新要点顺序" move={rows.length > 1 ? move : undefined}>
      {rows.map((row, index) => {
        const label = row.label || `第 ${index + 1} 条`;
        return <div key={keys[index]} className="announcement-highlight-row" data-sort-id={keys[index]} data-sort-title={label}>
          <div className="announcement-highlight-controls">
            {rows.length > 1 && <SortHandle title={label} />}
            <input aria-label={`第 ${index + 1} 条分类`} placeholder="分类" value={row.label} maxLength={32}
              onChange={event => onChange(rows.map((item, i) => i === index ? { ...item, label: event.target.value } : item))} />
            <button type="button" className="announcement-highlight-remove" title={`删除 ${label}`} aria-label={`删除 ${label}`}
              onClick={() => { setKeys(keys.filter((_, i) => i !== index)); onChange(rows.filter((_, i) => i !== index)); }}>
              <X size={18} aria-hidden />
            </button>
          </div>
          <textarea aria-label={`${label}正文`} placeholder="更新要点" rows={3} value={row.text} maxLength={600}
            onChange={event => onChange(rows.map((item, i) => i === index ? { ...item, text: event.target.value } : item))} />
        </div>;
      })}
    </RecommendationSort>
  </form>;
}
