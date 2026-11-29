"use client";

import { Check, Search } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { recommendationGroups, type RecommendationGroup } from "@/domain/guide-family-stats";
import { guideSearchKey } from "@/domain/guide-search";
import "./recommendation-board-picker.css";

export type BoardChoice = {
  sectionId: string;
  teamId: string;
  title: string;
  boardTitle: string;
  defaultGroup: RecommendationGroup;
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

export function RecommendationGuidePicker<T extends BoardChoice>({ choices, selected, onSelect }: {
  choices: T[];
  selected?: T;
  onSelect: (choice: T) => void;
}) {
  const [query, setQuery] = useState("");
  const listId = useId();
  const guides = useMemo(() => matchingRecommendationGuides(choices, query), [choices, query]);
  function select(guide: T) {
    onSelect(selected?.sectionId === guide.sectionId ? selected : guide);
  }
  return <div className="owner-board-picker" data-selected={selected ? true : undefined}>
    <label>搜索全部攻略
      <span className="owner-board-search"><Search size={16} aria-hidden />
        <input type="search" placeholder="阵容、棋子或别名" value={query} aria-controls={listId}
          onKeyDown={event => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (guides.length === 1) select(guides[0]);
          }}
          onChange={event => setQuery(event.target.value)} />
      </span>
    </label>
    <div className="owner-board-picker-list" id={listId} aria-label="可选阵容" role="group">
      {guides.map(guide => {
        const checked = selected?.sectionId === guide.sectionId;
        const group = recommendationGroups.find(item => item.id === guide.defaultGroup);
        return <button type="button" key={guide.sectionId} className="owner-board-guide"
          aria-pressed={checked} onClick={() => select(guide)}>
          <strong>{guide.title}</strong>{group && <small>{group.label}</small>}{checked && <Check size={16} aria-hidden />}
        </button>;
      })}
      {!guides.length && <p role="status">没有匹配的阵容</p>}
    </div>
    {selected && !guides.some(guide => guide.sectionId === selected.sectionId) &&
      <small className="owner-board-current">已选 · {selected.title}</small>}
  </div>;
}
