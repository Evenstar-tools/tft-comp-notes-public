import { boardNeighbors } from "./board-layout.ts";
import { duelIsTank, duelKey, duelMove, duelOpenings, duelPressure, duelTimeline,
  type DuelBoards, type DuelFrame, type DuelPiece, type DuelResult } from "./duel.ts";

type Change = { piece: DuelPiece; before: number; after: number };
type Option = {
  piece: DuelPiece;
  to: number;
  freed: DuelResult[];
  relief?: Change;
  cost?: Change;
  delay?: Change;
  spread: number;
};

export type DuelAdvice = Pick<Option, "piece" | "to" | "relief" | "cost" | "delay"> & {
  ready?: { piece: DuelPiece; target?: DuelPiece; step: number; before?: number };
};

function firstReady(frames: DuelFrame[], piece: DuelPiece) {
  for (const [step, frame] of frames.entries()) {
    const row = frame.results.find(r => r.source.side === "ally" && r.source.instanceId === piece.instanceId);
    if (row?.steps === 0) return { piece, step, target: row.targets.length === 1 ? row.targets[0] : undefined };
  }
}

// Compare one adjacent empty hex at a time. Count unique opening candidates
// separately from ties. Never turn a tie into a fraction of a guaranteed attack.
export function duelAdvice(boards: DuelBoards, ranges: ReadonlyMap<string, number>, frames: DuelFrame[]): DuelAdvice | undefined {
  const start = frames[0].results;
  const allies = start.filter(r => r.source.side === "ally");
  const blocked = allies.filter(r => r.reason === "blocked").map(r => r.source);
  const pressure = duelPressure(start);
  if (!blocked.length && !pressure.some(p => p.single >= 2 && duelIsTank(p.source))) return;
  const occupied = new Set(boards.ally.map(p => p.position));
  const options: Option[] = [];
  for (const { source: piece, range, reason } of allies) {
    if (!range || reason === "random") continue;
    for (const to of boardNeighbors(piece.position)) {
      if (occupied.has(to)) continue;
      const after = duelOpenings({ ...boards, ally: duelMove(boards.ally, piece.position, to) }, ranges);
      const rows = new Map(after.map(r => [duelKey(r.source), r]));
      if (allies.some(r => r.targets.length && !rows.get(duelKey(r.source))!.targets.length)) continue;
      const freed = blocked.map(p => rows.get(duelKey(p))!).filter(r => r.targets.length)
        .sort((a, b) => a.steps! - b.steps! || a.source.cell - b.source.cell);
      const incoming = new Map(duelPressure(after).map(p => [duelKey(p.source), p]));
      const changes = pressure.map(p => {
        const next = incoming.get(duelKey(p.source))!;
        return { piece: p.source, before: p.single, after: next.single, more: next.total > p.total };
      });
      if (changes.some(c => !duelIsTank(c.piece) && (c.more || c.after > c.before))) continue;
      // A smaller sum of squares rewards splitting a concentrated group over
      // two frontliners and rejects simply moving the whole group elsewhere.
      const spread = changes.reduce((sum, c) => sum + c.before ** 2 - c.after ** 2, 0);
      const relief = changes.filter(c => duelIsTank(c.piece) && c.before >= 2 && c.after < c.before)
        .sort((a, b) => b.before - a.before)[0];
      if (spread < 0) continue;
      const cost = changes.filter(c => c.after > c.before).sort((a, b) => b.after - a.after)[0];
      // A few more ties alone do not demonstrate another tank taking pressure.
      const shared = relief && cost && spread > 0 && cost.after < relief.before;
      if (!freed.length && !shared) continue;
      const delay = allies.flatMap(r => {
        const next = rows.get(duelKey(r.source))!;
        return r.steps !== undefined && next.steps !== undefined && next.steps > r.steps ?
          [{ piece: r.source, before: r.steps, after: next.steps }] : [];
      }).sort((a, b) => (b.after - b.before) - (a.after - a.before))[0];
      options.push({ piece, to, freed, relief, cost, delay, spread: shared ? spread : 0 });
    }
  }
  options.sort((a, b) => b.freed.length - a.freed.length ||
    (a.freed[0]?.steps ?? 0) - (b.freed[0]?.steps ?? 0) || b.spread - a.spread ||
    Number(!!a.delay) - Number(!!b.delay) || a.piece.cell - b.piece.cell || a.to - b.to);
  let fallback: DuelAdvice | undefined;
  for (const { piece, to, freed, spread, relief, cost, delay } of options) {
    if (spread > 0) fallback ??= { piece, to, relief, cost, delay };
    if (!freed.length) break;
    // The static opening alone does not prove an earlier attack position:
    // the enemy can move or another unit can claim the same destination.
    const trial = duelTimeline({ ...boards, ally: duelMove(boards.ally, piece.position, to) }, ranges);
    for (const row of freed) {
      const ready = firstReady(trial, row.source);
      const before = firstReady(frames, row.source)?.step;
      if (ready && ready.step < (before ?? Infinity)) {
        return { piece, to, ready: { ...ready, before }, relief, cost, delay };
      }
    }
  }
  return fallback;
}
