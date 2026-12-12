import { itemMap } from "@/data";
import rawEmblemSnapshot from "@/data/emblem-stats.json";
import { emblemMatches } from "./gear-library";
import { emblemItemId } from "./links";

export type EmblemSample = { games: number; mean: number | null; winRate: number | null };
type EmblemHolder = { unitId: string; games: number; mean: number; winRate: number; delta: number | null };
export type EmblemStat = EmblemSample & { sourceId: string; holders: EmblemHolder[] };
export const emblemSnapshot: {
  set: string; mode: string; patch: string; updatedAt?: string | null; source: string; days: number; minGames: number;
  emblems: Record<string, EmblemStat>;
} = rawEmblemSnapshot;
const emblemEntries = Object.entries(emblemSnapshot.emblems)
  .filter(([id]) => itemMap.has(emblemItemId(id)));

export function filterEmblems(query: string) {
  return emblemEntries.filter(([id]) => emblemMatches(id, query));
}
