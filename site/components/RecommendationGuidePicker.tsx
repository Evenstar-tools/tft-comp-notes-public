"use client";

import { Check, Search } from "lucide-react";
import { useId, useMemo, useRef, useState } from "react";
import { recommendationGroups, type RecommendationGroup } from "@/domain/guide-family-stats";
import { guideSearchKey } from "@/domain/guide-search";
import "./recommendation-board-picker.css";

export type BoardChoice = {
  sectionId: string;
  teamId: string;
  title: string;
  boardTitle: string;
  defaultGroup: RecommendationGroup;
  group?: RecommendationGroup;
  currentlyRecommended?: boolean;
  names: string[];
};

// The shortlist is in guide order, with the default board first in each guide.
export function matchingRecommendationGuides<T extends BoardChoice>(choices: T[], query: string): T[] {
  const groups = new Map<string, { entry: T; names: Set<string> }>();
  for (const board of choices) {
    const group = groups.get(board.sectionId);
    if (group) board.names.forEach(name => group.names.add(name));
    else groups.set(board.sectionId, { entry: board, names: new Set(board.names) });
  }
  const terms = query.trim().split(/\s+/).map(guideSearchKey).filter(Boolean);
  const matches = (names: Iterable<string>) => terms.every(term => [...names].some(name => name.includes(term)));
  return [...groups.values()]
    .filter(group => matches(group.names))
    .map(({ entry }) => ({ entry, titleMatch: matches([guideSearchKey(entry.title)]) }))
    .sort((a, b) => Number(b.titleMatch) - Number(a.titleMatch))
    .map(({ entry }) => entry);
}

export function RecommendationGuidePicker<T extends BoardChoice>({ choices, selected, original, manage, onSelect }: {
  choices: T[];
  selected?: T;
  original?: T;
  manage?: boolean;
  onSelect: (choice: T) => void;
}) {
  const [query, setQuery] = useState("");
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const guides = useMemo(() => matchingRecommendationGuides(choices, query), [choices, query]);
  // Returning to the card we opened must not replace its variant with the default board.
  function target(guide: T) {
    if (selected?.sectionId === guide.sectionId) return selected;
    return original?.sectionId === guide.sectionId ? original : guide;
  }
  return <div className="owner-board-picker" data-selected={selected ? true : undefined}>
    <label><span>搜索全部攻略{manage && <small aria-hidden>{guides.length} 套</small>}</span>
      <span className="owner-board-search"><Search size={16} aria-hidden />
        <input type="search" ref={input} placeholder="阵容、棋子或别名" value={query} aria-controls={listId}
          onKeyDown={event => {
            if (manage && event.key === "ArrowDown" && !event.nativeEvent.isComposing) {
              event.preventDefault();
              list.current?.querySelector("button")?.focus();
            }
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (guides.length === 1) onSelect(target(guides[0]));
          }}
          onChange={event => {
            if (manage && list.current) list.current.scrollTop = 0;
            setQuery(event.target.value);
          }} />
      </span>
    </label>
    <div className="owner-board-picker-list" id={listId} ref={list} aria-label="可选阵容" role="group"
      onKeyDown={event => {
        if (!manage || !["ArrowUp", "ArrowDown"].includes(event.key)) return;
        const row = (event.target as Element).closest("button");
        if (!row) return;
        event.preventDefault();
        const adjacent = event.key === "ArrowUp" ? row.previousElementSibling : row.nextElementSibling;
        if (adjacent instanceof HTMLButtonElement) adjacent.focus();
        else if (event.key === "ArrowUp") input.current?.focus();
      }}>
      {guides.map(guide => {
        const board = target(guide);
        const checked = selected?.teamId === board.teamId;
        const groupId = manage ? board.group ?? board.defaultGroup : guide.defaultGroup;
        const group = recommendationGroups.find(item => item.id === groupId);
        return <button type="button" key={guide.sectionId} className="owner-board-guide"
          aria-pressed={checked} onClick={() => onSelect(board)}>
          <strong>{guide.title}{manage && board.boardTitle && board.boardTitle !== guide.title && <small>{board.boardTitle}</small>}</strong>
          {manage ? <span className="owner-board-meta">
            <small>{group?.id === "featured" ? "独立推荐" : group?.label}</small>
            {board.currentlyRecommended && !checked && group?.id !== "featured" && <small>已推荐</small>}
          </span> : group && <small>{group.label}</small>}
          {checked && <Check size={16} aria-hidden />}
        </button>;
      })}
      {!guides.length && <p role="status">没有匹配的阵容{manage && query && <button type="button"
        onClick={() => { setQuery(""); input.current?.focus(); }}>清空搜索</button>}</p>}
    </div>
    {!manage && selected && !guides.some(guide => guide.sectionId === selected.sectionId) &&
      <small className="owner-board-current">已选 · {selected.title}</small>}
  </div>;
}
