"use client";

import { Check, ChevronDown, Search } from "lucide-react";
import { useCallback, useId, useMemo, useState } from "react";
import { guideSearchKey } from "@/domain/guide-search";
import "./recommendation-board-picker.css";

export type BoardChoice = {
  sectionId: string;
  teamId: string;
  title: string;
  boardTitle: string;
  names: string[];
};

export function RecommendationBoardPicker<T extends BoardChoice>({ choices, selected, onSelect }: {
  choices: T[];
  selected?: T;
  onSelect: (choice: T) => void;
}) {
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null | undefined>(selected?.sectionId);
  const listId = useId();
  const selectedRow = useCallback((node: HTMLButtonElement | null) => {
    const group = node?.closest<HTMLElement>(".owner-board-picker-list");
    if (node && group) {
      const row = node.getBoundingClientRect();
      const bounds = group.getBoundingClientRect();
      if (row.top < bounds.top) group.scrollTop += row.top - bounds.top;
      else if (row.bottom > bounds.bottom) group.scrollTop += row.bottom - bounds.bottom;
    }
  }, []);
  const groups = useMemo(() => {
    const terms = query.trim().split(/\s+/).map(guideSearchKey).filter(Boolean);
    const found = new Map<string, { title: string; boards: T[]; priority: number }>();
    for (const option of choices) {
      if (!terms.every(term => option.names.some(name => name.includes(term)))) continue;
      const title = guideSearchKey(option.title);
      const priority = terms.every(term => title.includes(term)) ? 0 : 1;
      const group = found.get(option.sectionId);
      if (group) {
        if (!group.boards.some(board => board.teamId === option.teamId)) group.boards.push(option);
      } else found.set(option.sectionId, { title: option.title, boards: [option], priority });
    }
    return [...found.entries()].sort(([, a], [, b]) => a.priority - b.priority);
  }, [choices, query]);
  const openId = expanded === undefined && query.trim() && groups.length === 1 ? groups[0][0] : expanded;
  const selectedVisible = selected && openId === selected.sectionId &&
    groups.some(([id, group]) => id === openId && group.boards.some(board => board.teamId === selected.teamId));
  return <div className="owner-board-picker" data-selected={selected ? true : undefined}>
    <label>搜索全部攻略
      <span className="owner-board-search"><Search size={16} aria-hidden />
        <input type="search" placeholder="阵容、棋盘、棋子或别名" value={query} aria-controls={listId}
          onKeyDown={event => { if (event.key === "Enter") event.preventDefault(); }}
          onChange={event => { setQuery(event.target.value); setExpanded(undefined); }} />
      </span>
    </label>
    <div className="owner-board-picker-list" id={listId} aria-label="攻略和棋盘" role="group">
      {groups.map(([id, group]) => <div key={id} className="owner-board-group">
        <button type="button" className="owner-board-guide" aria-expanded={openId === id}
          onClick={() => setExpanded(openId === id ? null : id)}>
          <strong>{group.title}</strong><small>{group.boards.length} 张棋盘</small><ChevronDown size={15} aria-hidden />
        </button>
        {openId === id && <div className="owner-board-stages" role="group" aria-label={group.title + "的棋盘"}>
          {group.boards.map(board => {
            const checked = selected?.sectionId === id && selected.teamId === board.teamId;
            return <button key={board.teamId} type="button" aria-pressed={checked} ref={checked ? selectedRow : undefined}
              onClick={() => { setExpanded(id); onSelect(board); }}><span>{board.boardTitle}</span>{checked && <Check size={16} aria-hidden />}</button>;
          })}
        </div>}
      </div>)}
      {!groups.length && <p role="status">没有匹配的攻略或棋盘</p>}
    </div>
    {selected && !selectedVisible && <small className="owner-board-current">当前棋盘 · {selected.title} · {selected.boardTitle}</small>}
  </div>;
}
