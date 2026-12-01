import { unpackPublicPagePayload } from "./public-page-payload.ts";
import type { CompTrendModel } from "../domain/comp-trends";
import type { Section } from "../domain/document";
import type { currentArtifactRanking } from "../server/artifact-trend";
import type { HomeFields } from "../domain/owner-content";
import type { PatchRecommendationBatch } from "../domain/patch-recommendations";

export type HomeGuideIndex = {
  sections: Section[];
  heroSections: Section[];
  recommendations?: PatchRecommendationBatch;
  baseRecommendations?: PatchRecommendationBatch;
  ownerHome?: HomeFields;
  trends?: CompTrendModel;
  artifactRanking?: ReturnType<typeof currentArtifactRanking>;
};

export function decodeHomeGuideIndex(encoded: string): HomeGuideIndex {
  return unpackPublicPagePayload<HomeGuideIndex>(encoded);
}
