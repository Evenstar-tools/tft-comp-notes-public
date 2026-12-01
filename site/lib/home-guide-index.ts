import { unpackPublicPagePayload } from "./public-page-payload.ts";
import type { CompTrendModel } from "../domain/comp-trends";
import type { Section } from "../domain/document";
import type { currentArtifactRanking } from "../server/artifact-trend";

export type HomeGuideIndex = {
  sections: Section[];
  heroSections: Section[];
  trends?: CompTrendModel;
  artifactRanking?: ReturnType<typeof currentArtifactRanking>;
};

export function decodeHomeGuideIndex(encoded: string): HomeGuideIndex {
  return unpackPublicPagePayload<HomeGuideIndex>(encoded);
}
