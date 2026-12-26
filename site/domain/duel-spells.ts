import { COLUMN_PITCH, hexPosition } from "./board-layout.ts";
import { duelDistance, duelKey, type DuelFrame, type DuelPiece } from "./duel.ts";

export type SpellChoice = { landing?: number; target?: string };
export type SpellView = {
  kind: "sweep" | "slam";
  source: DuelPiece;
  target: DuelPiece;
  landing: number;
  pinned: boolean;
  aimed: boolean;
  example?: boolean;
  jump: number;
  choices: number[];
  area: number[];
  hits: DuelPiece[];
  grazes: DuelPiece[];
};

const cells = Array.from({ length: 56 }, (_, i) => i);
const points = cells.map(hexPosition);

export function hasSpell(piece: DuelPiece) {
  return piece.unitId === "aurora" || piece.unitId === "alistar";
}

// Separate clear centre crossings from glancing rays by distance to the line.
// This is an illustration; neither a hitbox nor the client's aiming algorithm.
function inRay(from: number, through: number, cell: number, tolerance = .25) {
  const a = points[from], b = points[through], c = points[cell];
  const x = b.x-a.x, y = b.y-a.y, u = c.x-a.x, v = c.y-a.y;
  return u*x+v*y > 0 && (x*v-y*u)**2 <= (COLUMN_PITCH*tolerance)**2 * (x*x+y*y) + 1e-5;
}

export function spellView(frame: DuelFrame, source: DuelPiece, choice: SpellChoice): SpellView | undefined {
  if (!hasSpell(source)) return;
  const pieces = frame.results.map(r => r.source);
  const targets = pieces.filter(p => p.side !== source.side);
  if (!targets.length) return;
  const lock = targets.find(p => duelKey(p) === choice.target);
  if (source.unitId === "alistar") {
    const candidate = frame.results.find(r => r.source === source)?.targets[0];
    // There may be no attack candidate when blocked or using Fishbones.
    // Keep the range tool available with a labelled illustrative centre.
    const target = lock ?? candidate ?? targets.reduce((a, b) =>
      duelDistance(b.cell, source.cell).squared < duelDistance(a.cell, source.cell).squared ? b : a);
    const area = cells.filter(c => duelDistance(target.cell, c).hex <= 3);
    return { kind: "slam", source, target, landing: source.cell, aimed: !!lock, pinned: false, jump: 0,
      example: !lock && !candidate, choices: [], area, hits: targets.filter(p => area.includes(p.cell)), grazes: [] };
  }
  const occupied = new Set(pieces.map(p => p.cell));
  const choices = cells.filter(c => !occupied.has(c) && duelDistance(c, source.cell).hex <= 4);
  const pinned = choice.landing !== undefined && choices.includes(choice.landing);
  const origins = pinned ? [choice.landing!] : choices;
  let best: SpellView | undefined;
  // Prefer clear centre hits, then marginal coverage, then a shorter blink.
  const direction = source.side === "ally" ? 1 : -1;
  const order = (a: number, b: number) => direction * (a-b);
  const objectives = lock ? [lock] : targets.sort((a,b) => order(a.cell,b.cell));
  for (const landing of origins.sort(order)) {
    const jump = duelDistance(source.cell, landing).hex;
    for (const target of objectives) {
      const hits = targets.filter(p => inRay(landing, target.cell, p.cell));
      if (best && hits.length < best.hits.length) continue;
      const grazes = targets.filter(p => !hits.includes(p) && inRay(landing, target.cell, p.cell, .5));
      if (best && hits.length === best.hits.length && (grazes.length < best.grazes.length ||
          (grazes.length === best.grazes.length && jump >= best.jump))) continue;
      best = { kind: "sweep", source, landing, target, aimed: !!lock, pinned, jump, hits, grazes, choices, area: [] };
    }
  }
  if (best) best.area = cells.filter(c => inRay(best.landing, best.target.cell, c));
  return best;
}
