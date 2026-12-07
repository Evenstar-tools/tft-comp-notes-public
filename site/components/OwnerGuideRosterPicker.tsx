"use client";

import { useState } from "react";
import { UnitBrowser, type BrowserFilters } from "./UnitBrowser";

export function OwnerGuideRosterPicker({ add, selected = [] }: {
  add: (id: string) => void;
  selected?: string[];
}) {
  const [filters, setFilters] = useState<BrowserFilters>({ query: "", cost: 0, traitIds: [], unlock: false, view: "cards" });
  return <UnitBrowser selectedId={null} onSelect={add} filters={filters} onFiltersChange={setFilters} matrixDetails={null}
    renderList={units => {
      const matches = units.filter(unit => !selected.includes(unit.id));
      return <div className="owner-guide-pick-grid">
        {matches.slice(0, 16).map(unit => <button type="button" key={unit.id} onClick={() => add(unit.id)} aria-label={"加入" + unit.name}>
          <img src={unit.image} width={24} height={24} alt="" />{unit.name}
        </button>)}
        {!matches.length && <p>没有可加入的棋子</p>}
        {matches.length > 16 && <small>可搜索更多棋子</small>}
      </div>;
    }} />;
}
