"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import current from "@/data/current-patch.json";
import { getStatPeriod, statPeriodLabel, statPeriods, type StatPeriod } from "@/domain/stat-periods";
import { editionScope, isLiveLaunchTransition } from "@/domain/version-updates";
import "./stat-period.css";

export function useStatPeriod() {
  const period = getStatPeriod(useSearchParams().get("stats"));
  function selectPeriod(id: string) {
    const url = new URL(window.location.href);
    if (getStatPeriod(id)) url.searchParams.set("stats", id);
    else url.searchParams.delete("stats");
    const state = { ...window.history.state };
    delete state.__NA;
    delete state._N;
    window.history.replaceState(state, "", url);
  }
  return { period, selectPeriod };
}

// For statically rendered pages: reads ?stats= after mount instead of through
// useSearchParams, which would force the whole page to render on the client.
export function useClientStatPeriod(initialId?: string) {
  const [id, setId] = useState<string | null>(initialId ?? null);
  useEffect(() => {
    const read = () => setId(new URLSearchParams(window.location.search).get("stats"));
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  function selectPeriod(next: string) {
    const url = new URL(window.location.href);
    if (getStatPeriod(next)) url.searchParams.set("stats", next);
    else url.searchParams.delete("stats");
    const state = { ...window.history.state };
    delete state.__NA;
    delete state._N;
    window.history.replaceState(state, "", url);
    setId(getStatPeriod(next) ? next : null);
  }
  return { period: getStatPeriod(id), selectPeriod };
}

export function useStatArchive<T>(period: StatPeriod | undefined, dataset: "heroes" | "equipment") {
  const url = period && `/stats-history/${period.id}/${dataset}.json`;
  const [result, setResult] = useState<{ url: string; data?: T }>();
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    fetch(url, { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error("Archived stats unavailable");
      const data: T = await response.json();
      if (!controller.signal.aborted) setResult({ url, data });
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ url });
    });
    return () => controller.abort();
  }, [url]);
  if (!url) return { status: "current" } as const;
  if (result?.url !== url) return { status: "loading" } as const;
  return result.data === undefined ? { status: "error" } as const : { status: "ready", data: result.data } as const;
}

export function StatPeriodSelect({ period, onChange }: {
  period: StatPeriod | undefined;
  onChange: (id: string) => void;
}) {
  const currentSeason = editionScope(current.seasonId)?.split("-")[0];
  const options = isLiveLaunchTransition(current) ? statPeriods.filter(entry =>
    entry.id === period?.id || entry.season === currentSeason && entry.channel === "ranked") : statPeriods;
  if (!options.length) return null;
  return <label className="stat-period">
    <select aria-label="数据批次" value={period?.id ?? ""} onChange={event => onChange(event.target.value)}>
      <option value="">当前 · {current.label.split(" · ")[0]}</option>
      {options.map(entry => <option key={entry.id} value={entry.id}>{statPeriodLabel(entry, options)}</option>)}
    </select>
  </label>;
}
