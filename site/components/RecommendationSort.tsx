"use client";

import { GripVertical } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from "react";

import { recommendationGroups, type RecommendationGroup } from "@/domain/guide-family-stats";

type Move = (from: string, to: string | undefined, group?: RecommendationGroup, after?: boolean) => boolean | void;
type Drop = { node: HTMLElement; group?: RecommendationGroup; after: boolean };
function groupOf(node: Element) {
  const id = node.closest<HTMLElement>("[data-sort-group]")?.dataset.sortGroup;
  return recommendationGroups.find(group => group.id === id);
}
type Gesture = { pointer: number; source: HTMLElement; x: number; y: number; active: boolean };

export function SortHandle({ title }: { title: string }) {
  return <button type="button" className="recommendation-grip" data-sort-handle aria-label={"调整顺序：" + title}
    title="拖动排序，也可点选后再点目标位置，或使用方向键"><GripVertical size={18} aria-hidden /></button>;
}

export function RecommendationSort({ as: Tag = "div", className, label, move, canDrop, children }: {
  as?: "div" | "ol"; className?: string; label?: string; move?: Move; canDrop?: (teamId: string, group: RecommendationGroup) => boolean; children: ReactNode;
}) {
  const gesture = useRef<Gesture | null>(null);
  const target = useRef<Drop | null>(null);
  const ghost = useRef<HTMLSpanElement | null>(null);
  const frame = useRef(0);
  const skipClick = useRef(false);
  const [picked, setPicked] = useState<HTMLElement | null>(null);
  const [message, setMessage] = useState("");
  function stop() {
    cancelAnimationFrame(frame.current);
    if (gesture.current) delete gesture.current.source.dataset.moving;
    if (target.current) delete target.current.node.dataset.drop;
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
      if (!picked?.closest("[data-sortable]")?.contains(event.target as Node)) setPicked(null);
    }
    document.addEventListener("pointerdown", outside, true);
    return () => { delete picked.dataset.picked; document.removeEventListener("pointerdown", outside, true); };
  }, [picked]);

  function item(element: Element | null, list: Element) {
    const row = element?.closest<HTMLElement>("[data-sort-id]");
    return row?.closest("[data-sortable]") === list ? row : null;
  }
  function destination(hit: Element | null, list: HTMLElement) {
    if (!hit || !list.contains(hit)) return null;
    return item(hit, list) ?? hit.closest<HTMLElement>("[data-sort-end]");
  }
  function point(list: HTMLElement, x: number, y: number, source: HTMLElement): Drop | null {
    const hit = document.elementFromPoint(x, y);
    if (!hit || !list.contains(hit)) return null;
    let row = destination(hit, list);
    // Hit the nearest card when the pointer is in the grid gutter.
    if (!row && (hit === list || (hit instanceof HTMLElement && hit.hasAttribute("data-sort-list")))) {
      let nearest = Infinity;
      for (const child of hit.children) {
        if (!(child instanceof HTMLElement) || !child.dataset.sortId) continue;
        const b = child.getBoundingClientRect();
        const distance = Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom));
        if (distance < nearest) { nearest = distance; row = child; }
      }
    }
    if (!row || row === source) return null;
    const group = groupOf(row)?.id;
    if (group && canDrop && !canDrop(source.dataset.sortId!, group)) return null;
    const crossGroup = group && groupOf(source)?.id !== group;
    const bounds = row.getBoundingClientRect();
    const column = row.parentElement?.getBoundingClientRect().width === bounds.width;
    const after = crossGroup ? (column ? y >= bounds.top + bounds.height / 2 : x >= bounds.left + bounds.width / 2)
      : Boolean(source.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING);
    return { node: row, group, after };
  }
  function aim(list: HTMLElement, x: number, y: number) {
    const source = gesture.current?.source;
    if (!source) return;
    const drop = point(list, x, y, source);
    if (drop?.node === target.current?.node && drop?.after === target.current?.after) return;
    if (target.current) delete target.current.node.dataset.drop;
    target.current = drop;
    if (drop) drop.node.dataset.drop = drop.node.dataset.sortId ? drop.after ? "after" : "before" : "group";
  }
  function moveTo(source: HTMLElement, destination: HTMLElement, group?: RecommendationGroup, after = false) {
    const id = source.dataset.sortId;
    const targetId = destination.dataset.sortId;
    if (source !== destination && id && (targetId || group) && (!group || !canDrop || canDrop(id, group))) {
      const moved = move?.(id, targetId, group, after);
      const label = groupOf(destination)?.label;
      setMessage(moved === false ? "这个位置无法移入，请换一个位置" :
        (source.dataset.sortTitle ?? "") + (label ? "已移到 " + label : "已调整位置"));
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
      const pane = list.closest<HTMLElement>(".owner-placement-body, .owner-page-fields");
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
      const drop = g.active ? point(event.currentTarget, event.clientX, event.clientY, g.source) : null;
      skipClick.current = g.active;
      stop();
      if (drop) moveTo(g.source, drop.node, drop.group, drop.after);
    }}
    onLostPointerCapture={stop} onPointerCancel={stop}
    onClickCapture={event => {
      const row = picked ? destination(event.target as Element, event.currentTarget) : item(event.target as Element, event.currentTarget);
      if (skipClick.current && event.detail) { event.preventDefault(); event.stopPropagation(); skipClick.current = false; return; }
      if (!row) return;
      const handle = (event.target as Element).closest("[data-sort-handle]");
      if (!handle && (!picked || (event.target as Element).closest("button,nav") && !row.matches("button[data-sort-end]"))) return;
      event.preventDefault(); event.stopPropagation();
      if (picked) moveTo(picked, row, groupOf(row)?.id);
      else { setPicked(row); setMessage("点选目标位置，或按方向键移动"); }
    }}
    onKeyDown={event => {
      if (!(event.target as Element).closest("[data-sort-handle]")) return;
      const row = item(event.target as Element, event.currentTarget);
      if (!row || !["ArrowLeft","ArrowUp","ArrowRight","ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      const adjacent = ["ArrowLeft","ArrowUp"].includes(event.key) ? row.previousElementSibling : row.nextElementSibling;
      if (adjacent instanceof HTMLElement) { moveTo(row, adjacent); requestAnimationFrame(() => row.querySelector<HTMLElement>("[data-sort-handle]")?.focus()); }
    }}>{children}</Tag>
    <span className={picked || message.startsWith("这个位置") ? "recommendation-sort-hint" : "sr-only"} role="status">{message}</span></>;
}
