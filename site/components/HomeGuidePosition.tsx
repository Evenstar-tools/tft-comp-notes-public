"use client";

import { useLayoutEffect } from "react";
import { guideNavigationChange } from "@/domain/guide-navigation";
import { homeCardTarget, validHomeReturn } from "@/lib/home-position";

const storageKey = "tft-home-position";
type Position = { source: string; from: string; top: number; scroll: number; folds: Record<string, boolean> };

function currentPage() {
  return location.pathname + location.search + location.hash;
}

function pageFolds() {
  return document.querySelectorAll<HTMLDetailsElement>(".home-guide-library details[data-home-fold]");
}

function rememberCard(card: HTMLElement, from: string) {
  const position: Position = {
    source: currentPage(), from, top: card.getBoundingClientRect().top, scroll: window.scrollY,
    folds: Object.fromEntries(Array.from(pageFolds(), fold => [fold.dataset.homeFold!, fold.open])),
  };
  history.replaceState({ ...history.state, homeGuideVisit: position }, "");
  try { sessionStorage.setItem(storageKey, JSON.stringify(position)); } catch {}
}

function savedPosition(): Position | undefined {
  try {
    const value = JSON.parse(sessionStorage.getItem(storageKey) ?? "null");
    if (value && validHomeReturn(value.from) && Number.isFinite(value.top)) return value;
  } catch {
    // An unavailable session still supports return anchors.
  }
}

export function HomeGuidePosition() {
  useLayoutEffect(() => {
    function remember(event: MouseEvent) {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || !(event.target instanceof Element)) return;
      const link = event.target.closest<HTMLAnchorElement>("a[data-home-board], a.guide-result-main");
      const card = link?.closest<HTMLElement>("[id^='guide-card-']");
      if (!link || !card) return;
      const from = validHomeReturn(new URL(link.href).searchParams.get("from"));
      if (!from) return;
      rememberCard(card, from);
    }

    function rememberDeparture() {
      const entry: Position | undefined = history.state?.homeGuideVisit;
      if (entry?.source !== currentPage()) return;
      const target = homeCardTarget(new URL(entry.from, location.origin).hash);
      const card = target && document.getElementById(target.card);
      if (card) rememberCard(card, entry.from);
    }

    let pending: AbortController | undefined;
    function retryWhenReady(retry: () => void, card?: HTMLElement) {
      const current = currentPage();
      const controller = new AbortController();
      pending = controller;
      const { signal } = controller;
      const cancel = () => {
        controller.abort();
        pending = undefined;
      };
      const scroll = window.scrollY;
      const top = card?.getBoundingClientRect().top;
      const resume = () => {
        cancel();
        // Native scroll anchoring may change scrollY without moving the card.
        if (currentPage() !== current || (card && !card.isConnected)) return;
        if (window.scrollY === scroll || (card && top !== undefined && Math.abs(card.getBoundingClientRect().top - top) <= 1)) retry();
      };
      for (const event of ["pointerdown", "touchstart", "wheel", "keydown", "pagehide", "hashchange"]) {
        window.addEventListener(event, cancel, { signal, capture: true, passive: true });
      }
      if (!card) {
        window.addEventListener(guideNavigationChange, resume, { signal, once: true });
        return;
      }
      const observer = new MutationObserver(() => {
        if (card.querySelector(".guide-card-board")) resume();
      });
      observer.observe(card, { childList: true, subtree: true });
      window.addEventListener(guideNavigationChange, () => {
        if (currentPage() !== current || !card.isConnected) cancel();
      }, { signal });
      signal.addEventListener("abort", () => observer.disconnect(), { once: true });
    }

    function restore(afterFilters = false) {
      const current = currentPage();
      const entry: Position | undefined = history.state?.homeGuideVisit;
      // The guide's own return link creates a fresh entry with an explicit card anchor.
      const explicit = location.hash && document.referrer.startsWith(location.origin + "/guides/") ? savedPosition() : undefined;
      const saved = entry?.source === current ? entry : explicit?.from === current ? explicit : undefined;
      const target = homeCardTarget(saved ? new URL(saved.from, location.origin).hash : location.hash);
      const card = target && document.getElementById(target.card);
      if (!card) {
        // A public snapshot may not contain the result until its URL filters apply.
        if (saved && target && !afterFilters) retryWhenReady(() => restore(true));
        return;
      }
      if (saved?.folds) {
        for (const fold of pageFolds()) {
          const value = saved.folds[fold.dataset.homeFold!];
          if (typeof value === "boolean") fold.open = value;
        }
      }
      const link = Array.from(card.querySelectorAll<HTMLAnchorElement>("a[data-home-board]"))
        .find(anchor => anchor.dataset.homeBoard === target.board) ?? card.querySelector<HTMLAnchorElement>("a.guide-result-main");
      let focus: HTMLElement | null = link;
      for (let fold = link?.closest("details"); fold; fold = fold.parentElement?.closest("details")) {
        if (!saved?.folds) fold.open = true;
        else if (!fold.open) focus = fold.querySelector("summary");
      }
      if (saved && card.closest("details:not([open])") && Number.isFinite(saved.scroll)) window.scrollTo({ top: saved.scroll, behavior: "instant" });
      else if (saved) {
        const align = () => window.scrollBy({ top: card.getBoundingClientRect().top - saved.top, behavior: "instant" });
        align();
        if (Math.abs(card.getBoundingClientRect().top - saved.top) > 1) {
          // A lazy roster can appear well after the next frame, even without a resize.
          if (link?.matches('[aria-describedby*="guide-roster-"]') && !link.querySelector(".guide-card-board")) {
            retryWhenReady(align, card);
          } else {
            const clamped = window.scrollY;
            frame = requestAnimationFrame(() => {
              if (card.isConnected && currentPage() === current && window.scrollY === clamped) align();
            });
          }
        }
      } else card.scrollIntoView({ block: "start" });
      focus?.focus({ preventScroll: true });
    }

    let frame = requestAnimationFrame(() => restore());
    const afterNavigation = () => {
      pending?.abort();
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => restore());
    };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) afterNavigation(); };

    document.addEventListener("click", remember, true);
    window.addEventListener("pagehide", rememberDeparture);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("popstate", afterNavigation);
    return () => {
      pending?.abort();
      cancelAnimationFrame(frame);
      document.removeEventListener("click", remember, true);
      window.removeEventListener("pagehide", rememberDeparture);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("popstate", afterNavigation);
    };
  }, []);
  return null;
}
