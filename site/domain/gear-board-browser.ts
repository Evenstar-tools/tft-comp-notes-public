import type { CompareBoard } from "./guide-compare.ts";
import type { SiteSearchContext } from "./site-search.ts";

export type GearPeek = { level?: number; unit?: string; board?: string; related?: boolean };

export function gearBoardMatches(boards: CompareBoard[], units: ReadonlyMap<string, { cost: number }>,
  context: SiteSearchContext, view: GearPeek, holders: readonly string[]) {
  const { item } = context;
  if (!item) return [];
  const preferred = new Set(holders);
  return boards.flatMap(board => {
    if (board.pieces.some(p => p.unitId === context.exclude ||
      (!context.includeSeven && units.get(p.unitId)?.cost === 7))) return [];
    const candidates = board.pieces.filter(piece => {
      if (view.unit && piece.unitId !== view.unit) return false;
      if (context.lowCosts && (units.get(piece.unitId)?.cost ?? 99) > 3) return false;
      return view.related ? preferred.has(piece.unitId) : piece.items.includes(item);
    });
    if (!candidates.length) return [];
    const equipped = candidates.filter(p => p.items.includes(item));
    const users = (equipped.length ? equipped : candidates).map(p => p.unitId);
    return [{ board, users, worn: equipped.length > 0 }];
  }).sort((a,b) => Number(b.worn) - Number(a.worn) ||
    Number(b.users.some(id => preferred.has(id))) - Number(a.users.some(id => preferred.has(id))) ||
    (a.board.stats?.mean ?? 9) - (b.board.stats?.mean ?? 9));
}
