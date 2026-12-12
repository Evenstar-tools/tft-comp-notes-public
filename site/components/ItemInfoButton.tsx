"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { itemReference } from "@/data/item-reference";
import { itemName, recipeParts } from "@/domain/gear-library";
import type { Item } from "@/domain/types";
import { ItemIcon } from "./ItemIcon";

export function ItemInfoButton({ item, size }: { item: Item; size: number }) {
  const name = itemName(item);
  const reference = itemReference.items[item.id];
  const title = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);

  useLayoutEffect(() => {
    if (open) dialog.current?.showModal();
  }, [open]);

  return <>
    <button type="button" className="gear-info-button" ref={trigger} aria-haspopup="dialog"
      aria-label={"查看" + name + "效果"} title={reference?.description || name}
      onClick={() => setOpen(true)} onContextMenu={event => {
        event.preventDefault();
        setOpen(true);
      }}>
      <ItemIcon item={item} size={size} />
    </button>
    {open && <dialog className="gear-info-dialog" ref={dialog} aria-labelledby={title}
      onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
      onClose={() => {
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }}>
      <div>
        <header><ItemIcon item={item} size={36} /><h2 id={title}>{name}</h2>
          <button type="button" onClick={() => dialog.current?.close()}>关闭</button>
        </header>
        {!!reference?.stats.length && <dl className="gear-attributes">
          {reference.stats.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>}
        {!!item.components?.length && <p>{recipeParts(item).map(itemName).join(" + ")}</p>}
        <p className="gear-effect">{reference?.description || item.description || "暂无效果资料"}</p>
      </div>
    </dialog>}
  </>;
}
