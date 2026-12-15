import { season } from "@/data";
import currentPatch from "@/data/current-patch.json";
import catalog from "@/data/medley-groups.json";
import gearEvidence from "@/data/medley-gear-evidence.json";
import { currentWearerSnapshot } from "@/domain/gear-wearer";
import { buildMedleyFits, type MedleySyncMeta } from "@/domain/medley-fit";
import { medleyCatalogVerification, medleyEligibleGuideCount, medleyGuideRoutes } from "@/domain/medley-guide-routes";
import { publicGuidePublication } from "./publication";
import { packPublicPagePayload } from "./public-page-payload";

export type MedleyComputation = {
  key: string;
  packedFits: string;
  syncMeta: MedleySyncMeta;
};

let cachedComputation: MedleyComputation | null = null;
let cachedSource: Awaited<ReturnType<typeof publicGuidePublication>> = null;

export async function getMedleyFitsForCurrentPublication(): Promise<MedleyComputation> {
  const verification = medleyCatalogVerification(catalog, season.id);
  const publication = verification ? await publicGuidePublication() : null;
  const key = `${season.id}:${publication?.id ?? "none"}:${publication?.publishedAt ?? ""}`;

  if (cachedSource === publication && cachedComputation?.key === key) return cachedComputation;

  const routes = publication ? medleyGuideRoutes(publication.sections, publication.season, season) : [];
  const guideCount = publication ? medleyEligibleGuideCount(publication.sections, publication.season, season) : 0;
  const evidence = currentWearerSnapshot(gearEvidence, currentPatch) ? gearEvidence.rows : [];
  const fitsByGroup = buildMedleyFits(catalog.groups, routes, season.units, season.items, catalog.fixedUnit, 5, evidence);
  cachedComputation = {
    key,
    packedFits: packPublicPagePayload(fitsByGroup),
    syncMeta: {
      guideCount,
      routeCount: routes.length,
      publishedAt: publication?.publishedAt,
      verification,
    },
  };
  cachedSource = publication;
  return cachedComputation;
}
