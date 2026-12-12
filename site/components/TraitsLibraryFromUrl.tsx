"use client";
import { useEffect, useMemo, useState, useSyncExternalStore, type ComponentProps } from "react";
import { season, unitMap } from "@/data";
import type { TraitBoardIndex, TraitContext } from "@/domain/trait-performance";
import { canonicalGuidePath } from "@/domain/guide-slugs";
import { clearUrlPending } from "@/domain/url-pending";
import { unpackPublicPagePayload } from "@/lib/public-page-payload";
import { TraitsLibrary } from "./TraitsLibrary";

type LibraryProps = ComponentProps<typeof TraitsLibrary>;
type StaticProps = Pick<LibraryProps, "meta" | "overall" | "comparison">;
type GuideIndex = { links: TraitBoardIndex; context: TraitContext | null };

const noSubscription = () => () => {};
const noLinks: TraitBoardIndex = {};

function readUrl(search: string) {
  const params = new URLSearchParams(search);
  const trait = season.traits.find(entry => entry.id === params.get("trait"));
  const tier = Number(params.get("tier"));
  // Earlier lineup links carry unit IDs with an optional star suffix.
  const lineup = params.get("lineup")?.split(",", 10)
    .map(token => unitMap.get(token.replace(/\.[123]$/, ""))?.name).filter(Boolean).join(" ");
  return {
    initialSearch: search,
    initialQuery: params.get("q") ?? trait?.name ?? lineup ?? "",
    initialTrait: trait?.id,
    initialTier: trait?.thresholds.includes(tier) ? tier : undefined,
    guide: params.get("guide") ?? "",
    team: params.get("team") ?? "",
  };
}

// The traits page is prerendered without a query. After hydration this reads
// the URL immediately. Board comparisons load independently so a slow
// request cannot hide the selected trait or reset a user's filters.
export function TraitsLibraryFromUrl(staticProps: StaticProps) {
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  const url = useMemo(() => hydrated ? readUrl(window.location.search) : undefined, [hydrated]);
  const fromBoard = Boolean(url?.guide && url.team);
  const [index, setIndex] = useState<GuideIndex | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const query = fromBoard ? "?" + new URLSearchParams({ guide: url.guide, team: url.team }) : "";
    const timeout = window.setTimeout(() => {
      controller.abort();
      setIndex(null);
    }, 6500);
    fetch("/api/trait-guides" + query, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Trait guides unavailable");
        const { packed } = await response.json() as { packed: string };
        const data = unpackPublicPagePayload<GuideIndex>(packed);
        if (!controller.signal.aborted) setIndex(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setIndex(null);
      }).finally(() => window.clearTimeout(timeout));
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [url, fromBoard, attempt]);
  const ready = Boolean(url);
  useEffect(() => {
    if (ready) clearUrlPending();
  }, [ready]);
  const selection = ready && url ? url : { initialQuery: "", initialTrait: undefined, initialTier: undefined };
  return <div className="url-pending-scope">
    <TraitsLibrary key={ready ? "url" : "static"} {...staticProps}
      initialSearch={url?.initialSearch} initialQuery={selection.initialQuery} initialTrait={selection.initialTrait} initialTier={selection.initialTier}
      links={index?.links ?? noLinks} context={index?.context ?? undefined}
      boardReturn={fromBoard && url ? canonicalGuidePath(url.guide, url.team) : undefined}
      boardStatus={index === undefined ? "loading" : index === null || (fromBoard && !index.context) ? "error" : "ready"}
      onRetry={() => { setIndex(undefined); setAttempt(value => value + 1); }} />
  </div>;
}
