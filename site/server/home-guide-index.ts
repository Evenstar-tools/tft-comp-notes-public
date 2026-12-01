import { packPublicPagePayload } from "./public-page-payload.ts";
import type { Publication } from "../domain/document";
import type { HomeGuideIndex } from "../lib/home-guide-index";

// Published snapshots are replaced when the publication changes. Cache the
// public payload by snapshot object so a new publication is encoded immediately.
type HomeIndexView = "library" | "trends";
const packedIndexes = new WeakMap<Publication, Partial<Record<HomeIndexView, string>>>();

export function packedHomeGuideIndex(publication: Publication, build: () => HomeGuideIndex, view: HomeIndexView = "library"): string {
  const indexes = packedIndexes.get(publication) ?? {};
  const packed = indexes[view] ?? packPublicPagePayload(build());
  indexes[view] = packed;
  packedIndexes.set(publication, indexes);
  return packed;
}
