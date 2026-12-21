"use client";
import { useEffect, useMemo, useState } from "react";
import type { Section } from "@/domain/document";
import type { Team } from "@/domain/types";
import { applyBoardLayout, boardLayout, type BoardLayout } from "@/domain/published-board-layout";
import { changesPath, pilot, projectChange, scope, type Change } from "@/domain/position-pilot";

type Result = { team: Team; layout?: BoardLayout; note?: string };
export function usePublishedPosition(source: Section, team: Team | undefined, eligible: boolean) {
  const active = process.env.NEXT_PUBLIC_TFT_POSITION_PILOT === "1" && eligible &&
    source.id === pilot.section && team?.id === pilot.team && !team.pilotApplied ? team : undefined;
  const [result, setResult] = useState<Result>();
  useEffect(() => {
    if (!active || result?.team === active) return;
    const abort = new AbortController();
    const key = "tft.published.position/" + scope;
    let prior: Change | undefined;
    try {
      const seen = JSON.parse(localStorage.getItem(key) ?? "null");
      if (seen && projectChange(seen, active)) prior = seen;
    } catch { /* Storage may be disabled. */ }
    const timeout = setTimeout(() => abort.abort(), 2200);
    let disposed = false;
    async function load() {
      try {
        const response = await fetch(changesPath, { signal: abort.signal, credentials: "omit", cache: "no-store" });
        if (!response.ok) throw Error();
        const { change } = await response.json();
        if (change === undefined) throw Error();
        const layout = change === null ? boardLayout(active!) : projectChange(change, active!);
        if (disposed) return;
        if (!layout || (prior && prior.version > (change?.version ?? 0))) throw Error();
        if (change) {
          try { localStorage.setItem(key, JSON.stringify(change)); } catch { /* Private tab. */ }
        }
        setResult({ team: active!, layout });
      } catch {
        if (disposed) return;
        const layout = prior && projectChange(prior, active!);
        setResult(layout ? { team: active!, layout, note: "暂时显示上次核对的公开站位" }
          : { team: active!, note: "临时显示上次部署版本" });
      } finally { clearTimeout(timeout); }
    }
    void load();
    return () => { disposed = true; clearTimeout(timeout); abort.abort(); };
  }, [active, result]);
  const section = useMemo(() => {
    if (!active || result?.team !== active || !result.layout) return source;
    const update = (t: Team) => t.id === active.id ? applyBoardLayout(t, result.layout!) : t;
    return { ...source, team: source.team && update(source.team), teams: source.teams?.map(update) };
  }, [active, result, source]);
  return { section, pending: !!active && result?.team !== active, note: active && result?.team === active ? result.note : undefined };
}
