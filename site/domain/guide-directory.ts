import { guidePublicSlug } from "./guide-slugs.ts";

const coldGuides = new Set(["bodyguard-tibbers", "ocean-zoe", "yuumi-aurora"]);
const sharedCards = new Set(["guofeng-xayah", "hitmaker-draven", "true-damage-senna"]);

// The directory has two distinct strategies even when their boards qualify as a family.
export function standaloneDirectoryGuide(sectionId: string) {
  return guidePublicSlug(sectionId) === "heartsteel-ksante";
}

export type DirectoryCard<T> = T & { otherRoutes?: T[] };

/** Apply only to sorted, filtered directory results. The leading route determines
 * placement, while each route keeps its own card anchor, board and sample. */
export function directoryCards<T extends { section: { id: string } }>(results: T[], foldCold: boolean) {
  const cards: DirectoryCard<T>[] = [];
  const cold: DirectoryCard<T>[] = [];
  const leadBySection = new Map<string, DirectoryCard<T>>();
  for (const entry of results) {
    const id = entry.section.id;
    const slug = guidePublicSlug(id);
    if (foldCold && coldGuides.has(slug)) {
      cold.push(entry);
    } else if (sharedCards.has(slug)) {
      const lead = leadBySection.get(id);
      if (lead) {
        (lead.otherRoutes ??= []).push(entry);
      } else {
        const first = { ...entry };
        leadBySection.set(id, first);
        cards.push(first);
      }
    } else {
      cards.push(entry);
    }
  }
  return { cards, cold };
}
