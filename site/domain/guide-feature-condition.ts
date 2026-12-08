import { season, unitMap } from "@/data";
import augments from "@/data/augment-catalog.json";
import holders from "@/data/conditional-gear-unit-ids.json";
import names from "@/data/guide-feature-reference.json";
import nicknames from "@/data/unit-nicknames.json";
import type { GuideFeatureCondition, PlacementRecord } from "./guide-placement";

const emblemIds: Readonly<Record<string, string>> = names.emblemSourceIds;
const itemNames: Readonly<Record<string, string>> = names.itemNames;
const holderNames: Readonly<Record<string, string>> = names.holderNames;
const unitSources: Readonly<Record<string, string>> = holders.units;
const unitNicknames: Readonly<Record<string, string[]>> = nicknames;

const queryHasItem = (query: URLSearchParams, holder: string, item: string) => {
  const filters = [...query].filter(([key]) => key.startsWith("sf["));
  return query.getAll("unit").some(option => option.split(",").some(unit => unit.split("-")[0] === holder)) &&
    filters.some(([key, value]) => value === `${holder}-1&${item}-1` &&
      (/^sf\[0\]\[and\]\[\d+\]\[unit_item_unique\]$/.test(key) ||
        (filters.length === 1 && key === "sf[0][or][0][unit_item_unique]")));
};

export function resolveGuideFeature(record: Pick<PlacementRecord, "feature" | "url" | "queryParts">) {
  const feature: GuideFeatureCondition | undefined = record.feature;
  if (!feature || typeof feature.name !== "string" || !feature.name ||
      Object.keys(feature).some(key => key !== "kind" && key !== "name" && key !== "holder")) return;
  const urls = [record.url, ...(record.queryParts ?? []).flatMap(({ url, excludeUrl }) => excludeUrl ? [url, excludeUrl] : [url])];
  if (urls.some(url => !URL.canParse(url))) return;
  const queries = urls.map(url => new URL(url));
  if (queries.some(url => url.origin !== "https://www.metatft.com" || url.pathname !== "/explorer")) return;

  if (feature.kind === "augment") {
    if ("holder" in feature) return;
    const match = augments.rows.some(augment => augment.name === feature.name && queries.every(url => {
      const filters = url.searchParams.getAll("augment");
      return filters.length === 1 && filters[0] === augment.apiName;
    }));
    return match ? { name: feature.name } : undefined;
  }

  const holder = unitMap.get(feature.holder);
  const source = unitSources[feature.holder];
  if (!source || !holder) return;
  const ids = feature.kind === "emblem" ? season.traits.flatMap(trait =>
    `${trait.name}转` === feature.name && emblemIds[trait.id] ? [emblemIds[trait.id]] : []) :
    season.items.filter(item => item.category === feature.kind && (feature.kind === "radiant" || feature.kind === "artifact") &&
      (item.name === feature.name || itemNames[item.id] === feature.name)).map(item => item.id);
  if (!ids.some(item => queries.every(url => queryHasItem(url.searchParams, source, item)))) return;
  const alias = holderNames[holder.id];
  return { name: feature.name, holderName: unitNicknames[holder.id]?.includes(alias) ? alias : holder.name };
}
