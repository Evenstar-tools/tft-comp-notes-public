import augments from "../data/hero-augments.json" with { type: "json" };
import rankedAugments from "../data/hero-augments-ranked.json" with { type: "json" };
import currentPatch from "../data/current-patch.json" with { type: "json" };
import type { Section } from "./document";
import { activePatchVersion, editionScope } from "./version-updates.ts";

export const heroAugmentCategory = "英雄强化阵容";
export const heroAugmentLibrary = "/?view=hero-augments";
export const heroAugmentLabel = "专属强化：";
export const heroAugmentGearSource = "https://mobalytics.gg/tft/guides/set-19-best-items#hero-augment-builds";
export const rankedHeroAugmentSources = rankedAugments.sources;
type AugmentEntry = (typeof augments)[number];
export type HeroAugment = Omit<AugmentEntry, "startingMana" | "maxMana"> & {
  effect?: string;
  startingMana?: number;
  maxMana?: number;
};
export const heroAugmentsById = new Map(augments.map(augment => [augment.id, augment]));
const byUnit = new Map(augments.map(augment => [augment.unitId, augment]));
const rankedById = new Map(rankedAugments.rows.map(augment => [augment.id, augment]));
const currentEditionPrefix = `s19-live-${currentPatch.metaTftPatch.patch}.`;

export function heroAugmentForUnit(unitId: string, edition: string): HeroAugment | undefined {
  const augment = byUnit.get(unitId);
  if (!augment) return;
  const scope = editionScope(edition);
  if (scope === "s19-pbe") return augment;
  if (scope !== "s19-live") return;
  const ranked = rankedById.get(augment.id);
  if (!ranked) return;
  const currentVerifiedPatch = activePatchVersion(currentPatch) === rankedAugments.patch &&
    edition.startsWith(currentEditionPrefix) && edition.endsWith("." + currentPatch.build);
  const verifiedSkill = edition === rankedAugments.edition || currentVerifiedPatch;
  return {
    ...augment,
    ability: verifiedSkill ? ranked.ability : ranked.effect,
    effect: ranked.effect,
    startingMana: verifiedSkill ? ranked.startingMana : undefined,
    maxMana: verifiedSkill ? ranked.maxMana : undefined,
  };
}

export function heroAugmentProfileLink(augment: HeroAugment) {
  return "/heroes?" + new URLSearchParams({ unit: augment.unitId, augment: augment.id });
}

export function heroAugmentForGuide(section: Section) {
  if (section.category !== heroAugmentCategory) return;
  const label = section.blocks.find(block => block.type === "text" && block.text?.startsWith(heroAugmentLabel));
  const name = label?.text?.slice(heroAugmentLabel.length).trim();
  return augments.find(augment => augment.name === name || augment.label === name);
}

export function omitRepeatedHeroEntry(text: string, augment: HeroAugment, unitName?: string) {
  if (!text.startsWith(augment.round)) return text;
  const selection = text.slice(augment.round.length).trimStart().match(/^拿(?:到)?\s*([\s\S]+)$/)?.[1];
  const name = [augment.label, augment.name, unitName && `${unitName}专属`].find(label => label && selection?.startsWith(label));
  if (!selection || !name) return text;
  return selection.slice(name.length).match(/^\s*(?:才走。|[，。]|就)\s*([\s\S]+)$/)?.[1] ?? text;
}
