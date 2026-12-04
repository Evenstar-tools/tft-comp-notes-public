"use client";
import { useEffect, useMemo, useState, useSyncExternalStore, type ComponentProps } from "react";
import { season } from "@/data";
import type { TraitBoardIndex, TraitContext } from "@/domain/trait-performance";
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
  return {
    initialQuery: params.get("q") ?? trait?.name ?? "",
    initialTrait: trait?.id,
    initialTier: trait?.thresholds.includes(tier) ? tier : undefined,
    guide: params.get("guide") ?? "",
    team: params.get("team") ?? "",
  };
}

// The traits page is prerendered without a query. After hydration this reads
// the URL, loads guide boards from /api/trait-guides and remounts the library
// with the URL's selection. A board comparison (?guide=&team=) sets the
// library's initial state, so it remounts once that context has loaded.
export function TraitsLibraryFromUrl(staticProps: StaticProps) {
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  const url = useMemo(() => hydrated ? readUrl(window.location.search) : undefined, [hydrated]);
  const fromBoard = Boolean(url?.guide && url.team);
  const [index, setIndex] = useState<GuideIndex | null>();
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    const query = fromBoard ? "?" + new URLSearchParams({ guide: url.guide, team: url.team }) : "";
    fetch("/api/trait-guides" + query, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error("Trait guides unavailable");
        const { packed } = await response.json() as { packed: string };
        const data = unpackPublicPagePayload<GuideIndex>(packed);
        if (!controller.signal.aborted) setIndex(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setIndex(null);
      });
    return () => controller.abort();
  }, [url, fromBoard]);
  const ready = Boolean(url) && (!fromBoard || index !== undefined);
  useEffect(() => {
    if (ready) clearUrlPending();
  }, [ready]);
  const selection = ready && url ? url : { initialQuery: "", initialTrait: undefined, initialTier: undefined };
  return <div className="url-pending-scope">
    <TraitsLibrary key={ready ? "url" : "static"} {...staticProps}
      initialQuery={selection.initialQuery} initialTrait={selection.initialTrait} initialTier={selection.initialTier}
      links={index?.links ?? noLinks} context={ready ? index?.context ?? undefined : undefined} />
  </div>;
}
