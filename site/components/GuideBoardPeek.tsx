"use client";

import type { ReactNode } from "react";
import type { BoardSetup, Season } from "@/domain/types";
import { smallPortrait } from "@/domain/small-portrait.mjs";
import { Board } from "./Board";
import { ItemIcon } from "./ItemIcon";
import "./guide-board-peek.css";

export default function GuideBoardPeek({ board, data, controls, actions, note, focusItem }: {
  board: BoardSetup; data: Season; controls: ReactNode; actions: ReactNode; note?: ReactNode; focusItem?: string;
}) {
  const items = new Map(data.items.map(item => [item.id, item]));
  const equipped = board.pieces.filter(piece => piece.items.length).sort((a,b) =>
    (focusItem ? Number(b.items.includes(focusItem)) - Number(a.items.includes(focusItem)) : 0) ||
    b.items.length - a.items.length);
  return <div className="guide-peek">
    <div className="guide-peek-controls">{controls}</div>
    <div className="read-board">
      <Board data={data} pieces={board.pieces} flexSlots={board.flexSlots} instrumentPositions={board.instrumentPositions}
        selectedId={null} targeting={null} onCell={() => {}} readOnly />
    </div>
    <div className="guide-peek-body">
      {equipped.length > 0 && <ul className="guide-peek-gear">
        {equipped.map(piece => {
          const unit = data.units.find(candidate => candidate.id === piece.unitId);
          if (!unit) return null;
          return <li key={piece.instanceId}>
            <img width={39} height={39} src={smallPortrait(unit.image)} className={"cost-" + unit.cost} alt="" />
            <span><b>{unit.name}</b><span>{piece.items.map((id, i) => {
              const item = items.get(id);
              return <span title={item?.name ?? id} data-focus={focusItem === id || undefined} key={i}>
                <ItemIcon item={item} size={23} defer={false} />
              </span>;
            })}</span></span>
          </li>;
        })}
      </ul>}
      {note && <div className="guide-peek-note">{note}</div>}
      <div className="guide-peek-actions">{actions}</div>
    </div>
  </div>;
}
