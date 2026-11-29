"use client";

import { GripVertical } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

type Move = (from: string, to: string) => void;
type Gesture = { pointer: number; source: HTMLElement; x: number; y: number; active: boolean };

export function SortHandle({ title }: { title: string }) {
  return <button type="button" className="recommendation-grip" data-sort-handle aria-label={"调整顺序：" + title}
    title="拖动排序，也可点选后再点目标位置，或使用方向键"><GripVertical size={18} aria-hidden /></button>;
}

export function RecommendationSort({ as: Tag = "div", className, label, move, children }: {
  as?: "div" | "ol"; className?: string; label?: string; move?: Move; children: ReactNode;
}) {
  const gesture = useRef<Gesture | null>(null);
  const target = useRef<HTMLElement | null>(null);
  const ghost = useRef<HTMLSpanElement | null>(null);
  const frame = useRef(0);
  const skipClick = useRef(false);
  const [picked, setPicked] = useState<HTMLElement | null>(null);
  const [message, setMessage] = useState("");
  function stop() {
    cancelAnimationFrame(frame.current);
    if (gesture.current) delete gesture.current.source.dataset.moving;
    if (target.current) delete target.current.dataset.drop;
    ghost.current?.remove();
    ghost.current = null;
    gesture.current = null;
    target.current = null;
  }
  const enabled = Boolean(move);
  useEffect(() => {
    if (!enabled) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || (!gesture.current && !picked)) return;
      event.preventDefault(); event.stopImmediatePropagation();
      skipClick.current = Boolean(gesture.current?.active);
      stop(); setPicked(null);
    }
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, [enabled, picked]);
  useEffect(() => stop, []);
  useEffect(() => {
    if (!picked) return;
    picked.dataset.picked = "true";
    function outside(event: globalThis.PointerEvent) {
      if (!picked?.parentElement?.contains(event.target as Node)) setPicked(null);
    }
    document.addEventListener("pointerdown", outside, true);
    return () => { delete picked.dataset.picked; document.removeEventListener("pointerdown", outside, true); };
  }, [picked]);

  function item(element: Element | null, list: Element) {
    const row = element?.closest<HTMLElement>("[data-sort-id]");
    return row?.parentElement === list ? row : null;
  }
  function point(list: HTMLElement, x: number, y: number) {
    const hit = document.elementFromPoint(x, y);
    let row = item(hit, list);
    // The gutter between cards is also a valid drop location.
    if (hit === list) {
      let nearest = Infinity;
      for (const child of list.children) {
        if (!(child instanceof HTMLElement) || !child.dataset.sortId) continue;
        const b = child.getBoundingClientRect();
        const distance = Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));
        if (distance < nearest) { nearest = distance; row = child; }
      }
    }
    return row;
  }
  function aim(list: HTMLElement, x: number, y: number) {
    const row = point(list, x, y);
    if (row === target.current) return;
    if (target.current) delete target.current.dataset.drop;
    target.current = row;
    const source = gesture.current?.source;
    if (row && source && source !== row) {
      row.dataset.drop = source.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING ? "after" : "before";
    }
  }
  function moveTo(source: HTMLElement, destination: HTMLElement) {
    if (source !== destination && source.dataset.sortId && destination.dataset.sortId) {
      move?.(source.dataset.sortId, destination.dataset.sortId);
      setMessage(source.dataset.sortTitle + "，移至第 " + (Array.from(destination.parentElement!.children).indexOf(destination) + 1) + " 位");
    }
    setPicked(null);
  }
  function pointerMove(event: PointerEvent<HTMLElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== event.pointerId) return;
    if (!g.active && Math.hypot(event.clientX - g.x, event.clientY - g.y) < 5) return;
    const list = event.currentTarget;
    if (!g.active) {
      g.active = true;
      g.source.dataset.moving = "true";
      setPicked(null);
      const badge = document.createElement("span");
      badge.className = "recommendation-drag-label";
      badge.textContent = g.source.dataset.sortTitle ?? "";
      badge.setAttribute("aria-hidden", "true");
      (list.closest("dialog,[role=dialog]") ?? document.body).append(badge);
      ghost.current = badge;
      const pane = list.closest<HTMLElement>(".owner-placement-body");
      const scroller = pane ?? document.scrollingElement;
      function scroll() {
        const active = gesture.current;
        if (!active || !scroller) return;
        const box = pane?.getBoundingClientRect();
        const top = Math.max(0, box?.top ?? 0), bottom = Math.min(innerHeight, box?.bottom ?? innerHeight);
        const dy = active.y < top + 48 ? -12 : active.y > bottom - 48 ? 12 : 0;
        if (dy) { scroller.scrollBy(0, dy); aim(list, active.x, active.y); }
        frame.current = requestAnimationFrame(scroll);
      }
      frame.current = requestAnimationFrame(scroll);
    }
    g.x = event.clientX; g.y = event.clientY;
    if (ghost.current) {
      const left = Math.max(4, Math.min(innerWidth - ghost.current.offsetWidth - 4, g.x + 12));
      ghost.current.style.transform = `translate(${left}px, ${Math.max(4, g.y - 42)}px)`;
    }
    aim(list, g.x, g.y);
  }
  if (!move) return <Tag className={className} aria-label={label}>{children}</Tag>;
  return <><Tag className={className} aria-label={label} data-sortable
    onPointerDown={event => {
      if (!event.isPrimary || event.button !== 0) return;
      const el = event.target as Element;
      const source = item(el, event.currentTarget);
      if (!source) return;
      skipClick.current = false;
      const handle = el.closest("[data-sort-handle]");
      if (!handle && (event.pointerType !== "mouse" || el.closest("button,input,select,nav,a:not(.home-patch-card-link)"))) return;
      gesture.current = { pointer: event.pointerId, source, x: event.clientX, y: event.clientY, active: false };
      el.setPointerCapture(event.pointerId);
    }}
    onDragStart={event => { if (gesture.current) event.preventDefault(); }}
    onPointerMove={pointerMove}
    onPointerUp={event => {
      const g = gesture.current;
      if (!g || g.pointer !== event.pointerId) return;
      const row = point(event.currentTarget, event.clientX, event.clientY);
      skipClick.current = g.active;
      stop();
      if (g.active && row) moveTo(g.source, row);
    }}
    onLostPointerCapture={stop} onPointerCancel={stop}
    onClickCapture={event => {
      const row = item(event.target as Element, event.currentTarget);
      if (skipClick.current && event.detail) { event.preventDefault(); event.stopPropagation(); skipClick.current = false; return; }
      if (!row) return;
      const handle = (event.target as Element).closest("[data-sort-handle]");
      if (!handle && (!picked || (event.target as Element).closest("button,nav"))) return;
      event.preventDefault(); event.stopPropagation();
      if (picked) moveTo(picked, row);
      else { setPicked(row); setMessage("点选组内目标位置，或按方向键移动"); }
    }}
    onKeyDown={event => {
      if (!(event.target as Element).closest("[data-sort-handle]")) return;
      const row = item(event.target as Element, event.currentTarget);
      if (!row || !["ArrowLeft","ArrowUp","ArrowRight","ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const adjacent = ["ArrowLeft","ArrowUp"].includes(event.key) ? row.previousElementSibling : row.nextElementSibling;
      if (adjacent instanceof HTMLElement) { moveTo(row, adjacent); requestAnimationFrame(() => row.querySelector<HTMLElement>("[data-sort-handle]")?.focus()); }
    }}>{children}</Tag>
    <span className={picked ? "recommendation-sort-hint" : "sr-only"} role="status">{message}</span></>;
}
