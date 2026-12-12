import { z } from "zod";
import { maxBoardConditions } from "@/domain/board-search-query";
import { searchQueryLimit } from "@/domain/site-search";

const level = z.number().int().min(1).max(12);
const identifier = z.string().min(1).max(100);
const searchContext = z.object({
  item: identifier.optional(), augmentId: identifier.optional(), level: level.optional(),
  exclude: identifier.optional(), lowCosts: z.boolean().optional(), includeSeven: z.boolean().optional(),
  boardLookup: z.object({
    group: z.enum(["reroll", "fast8", "fast9"]).optional(), sectionId: identifier.optional(),
    rollLevel: level.optional(), terms: z.array(z.string().max(searchQueryLimit)).max(maxBoardConditions).optional(),
  }).optional(),
});

export const searchInput = z.object({
  query: z.string().trim().min(1).max(searchQueryLimit),
  exclude: identifier.optional(),
  includeSeven: z.boolean().optional(),
  context: searchContext.optional(),
});

export function readSearchContext(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 4096) return;
  try {
    return searchContext.safeParse(JSON.parse(raw)).data;
  } catch {
    return;
  }
}
