import type { Piece } from "./types.ts";

export type DuelSide = "ally" | "enemy";
export type DuelBoards = Record<DuelSide, Piece[]>;
export type DuelPiece = Piece & { side: DuelSide; cell: number };
export type DuelResult = {
  source: DuelPiece;
  range?: number;
  targets: DuelPiece[];
  steps?: number;
  distance?: number;
  reason?: "role" | "blocked" | "random" | "unknown" | "empty";
};

// Set 19 base attack ranges and targeting roles. See docs/双棋盘对位.md.
// Keep unknown champions out of predictions, rather than guessing from their position.
const profiles = new Map<string, { range: number; priority: number }>();
function group(range: number, priority: number, ids: string) {
  for (const id of ids.split(" ")) profiles.set(id, { range, priority });
}
group(1, 0, "alistar amumu annie braum dr-mundo ekko elise galio garen gragas illaoi k-sante kennen kobuko leona lillia nasus olaf rell renekton sett shyvana swain taric thresh tibbers wukong yorick zac");
group(1, 1, "akali-true-damage camille evelynn jax katarina kayn lee-sin mordekaiser nunu-willump pyke qiyana smeech vi viego yasuo yone");
group(1, 2, "akali-kda briar locke");
group(2, 1, "baron-nashor graves gwen vladimir");
group(2, 2, "rakan");
group(4, 1, "ahri alune aurora bard draven ezreal gnar janna jinx karthus kayle lucian lulu lux malzahar mel miss-fortune neeko renata-glasc samira senna seraphine syndra taliyah teemo tristana twisted-fate varus xayah yunara yuumi zeri ziggs zoe");
group(5, 1, "aphelios ashe jhin kai-sa vayne");
group(6, 1, "nidalee");
group(10, 1, "sona");

export function duelRange(piece: Pick<Piece, "unitId" | "items">) {
  const base = profiles.get(piece.unitId)?.range;
  return base && base + piece.items.reduce((n, item) => n + (item === "DA_Artifact_RapidFireCannon" ? 1 : item === "DA_Artifact_Fishbones" ? 2 : 0), 0);
}

// Both sources are authored as the lower 4 rows. Rotate the opponent by 180°.
export function duelCell(side: DuelSide, position: number) {
  return side === "ally" ? 28 + position : 27 - position;
}

export function duelMove(pieces: Piece[], from: number, to: number) {
  if (from === to || !Number.isInteger(to) || to < 0 || to >= 28 || !pieces.some(piece => piece.position === from)) return pieces;
  return pieces.map(piece => piece.position === from ? { ...piece, position: to }
    : piece.position === to ? { ...piece, position: from } : piece);
}

export function duelMirror(pieces: Piece[]) {
  return pieces.map(piece => ({ ...piece, position: piece.position + 6 - 2 * (piece.position % 7) }));
}

// Convert odd-row offsets to axial coordinates. d² = dq² + dq·dr + dr²
// is the exact centre distance squared in units of one hex pitch.
function offset(cell: number) {
  const row = Math.floor(cell / 7);
  return { q: cell % 7 - Math.floor(row / 2), r: row };
}
const cells = Array.from({ length: 56 }, (_, index) => index);
const metrics = cells.map(a => cells.map(b => {
  const x = offset(a), y = offset(b);
  const q = x.q - y.q, r = x.r - y.r;
  return { hex: Math.max(Math.abs(q), Math.abs(r), Math.abs(q + r)), squared: q*q + q*r + r*r };
}));
const neighbors = cells.map(a => cells.filter(b => metrics[a][b].hex === 1));

export function duelDistance(a: number, b: number) {
  return metrics[a][b];
}

function walk(start: number, occupied: Set<number>) {
  const queue = [start];
  const steps = new Map([[start, 0]]);
  for (const here of queue) {
    for (const next of neighbors[here]) {
      if (steps.has(next) || occupied.has(next)) continue;
      steps.set(next, steps.get(here)! + 1);
      queue.push(next);
    }
  }
  return steps;
}

// Backtrack the BFS layers from *all* equally short attack positions. A step
// towards the target's centre alone can strand a melee unit behind its allies.
function firstSteps(row: DuelResult, reach: Map<number, number>) {
  const { targets, steps, range, source } = row;
  if (!steps || !range) return [];
  const distance = (cell: number) => Math.min(...targets.map(target => metrics[cell][target.cell].squared));
  let layer = new Set([...reach].filter(([cell, cost]) =>
    cost === steps && targets.some(t => metrics[cell][t.cell].hex <= range)).map(([cell]) => cell));
  for (let cost = steps - 1; cost > 0; cost--) {
    layer = new Set([...layer].flatMap(cell => neighbors[cell].filter(next => reach.get(next) === cost)));
  }
  return [...layer].sort((a, b) => distance(a) - distance(b) || (source.side === "ally" ? a - b : b - a));
}

function opening(source: DuelPiece, foes: DuelPiece[], occupied: Set<number>, override?: number,
  routes?: Map<number, number[]>): DuelResult {
  const range = override ?? duelRange(source);
  const empty = { source, range, targets: [] };
  if (!foes.length) return { ...empty, reason: "empty" };
  if (source.items.includes("DA_Artifact_Fishbones")) return { ...empty, reason: "random" };
  if (!range) return { ...empty, reason: "unknown" };
  const reach = walk(source.cell, occupied);
  const candidates = foes.flatMap(target => {
    // BFS order guarantees the first empty attack cell costs the fewest steps.
    for (const [cell, steps] of reach) {
      if (metrics[cell][target.cell].hex <= range) return [{
        target, steps, ...metrics[source.cell][target.cell], priority: profiles.get(target.unitId)?.priority ?? 1,
      }];
    }
    return [];
  });
  if (!candidates.length) return { ...empty, reason: "blocked" };
  candidates.sort((a, b) => a.steps - b.steps || a.hex - b.hex || a.squared - b.squared || a.priority - b.priority);
  const first = candidates[0];
  const peers = candidates.filter(c => c.steps === first.steps && c.hex === first.hex);
  const nearest = peers.filter(c => c.squared === first.squared && c.priority === first.priority);
  // Recheck adjacent higher-priority targets only within the same walk and hex tier.
  // A tie is a set of alternatives, never resolved by the array or board order.
  const targets = new Set<DuelPiece>();
  let priorityBreak = peers.some(c => c.squared === first.squared && c.priority > first.priority);
  for (const c of nearest) {
    const adjacent = peers.filter(p => p.priority < c.priority && metrics[p.target.cell][c.target.cell].hex === 1)
      .sort((a, b) => a.priority - b.priority || a.squared - b.squared);
    if (!adjacent.length) targets.add(c.target);
    else {
      priorityBreak = true;
      for (const p of adjacent) if (p.priority === adjacent[0].priority && p.squared === adjacent[0].squared) targets.add(p.target);
    }
  }
  const result: DuelResult = { source, range, targets: [...targets], steps: first.steps,
    distance: first.hex, reason: priorityBreak ? "role" : undefined };
  if (routes && result.steps) routes.set(source.cell, firstSteps(result, reach));
  return result;
}

export function duelKey(piece: Pick<DuelPiece, "side" | "instanceId">) {
  return piece.side + ":" + piece.instanceId;
}

function initialBoard(sides: DuelBoards) {
  const layer = (side: DuelSide) => sides[side].map(piece => ({ ...piece, side, cell: duelCell(side, piece.position) }));
  return [...layer("ally"), ...layer("enemy")];
}

function aim(pieces: DuelPiece[], ranges: ReadonlyMap<string, number>, routes?: Map<number, number[]>) {
  const ally = pieces.filter(p => p.side === "ally"), enemy = pieces.filter(p => p.side === "enemy");
  const occupied = new Set(pieces.map(piece => piece.cell));
  return pieces.map(piece => opening(piece, piece.side === "ally" ? enemy : ally, occupied,
    ranges.get(duelKey(piece)), routes));
}

export function duelOpenings(sides: DuelBoards, ranges: ReadonlyMap<string, number> = new Map()) {
  return aim(initialBoard(sides), ranges);
}

export type DuelFrame = {
  results: DuelResult[];
  /** Planned moves from this snapshot, keyed by the occupied full-board cell. */
  moves: Map<number, number>;
  waiting: number[];
  stop?: "settled" | "cycle" | "limit";
};

// One possible opening, not a game clock. A vacated hex only becomes available
// on the next snapshot. Even a unit that couldn't move gets to search again.
export function duelTimeline(sides: DuelBoards, ranges: ReadonlyMap<string, number> = new Map()) {
  const frames: DuelFrame[] = [];
  let pieces = initialBoard(sides);
  const seen = new Set<string>();
  for (let step = 0; ; step++) {
    const routes = new Map<number, number[]>();
    const results = aim(pieces, ranges, routes);
    const frame: DuelFrame = { results, moves: new Map(), waiting: [] };
    frames.push(frame);
    if (!routes.size) frame.stop = "settled";
    else if (step === 12) frame.stop = "limit";
    if (frame.stop) return frames;

    // Resolve reservations without reference to roster order. Give the most
    // constrained unit first pick, then the nearer one. Alternate sides on ties.
    const first = step % 2 ? "enemy" : "ally";
    const walkers = results.filter(r => routes.has(r.source.cell)).sort((a, b) =>
      routes.get(a.source.cell)!.length - routes.get(b.source.cell)!.length || a.steps! - b.steps! ||
      Number(b.source.side === first) - Number(a.source.side === first) ||
      (a.source.side === "ally" ? a.source.cell - b.source.cell : b.source.cell - a.source.cell));
    const reserved = new Set<number>();
    for (const { source } of walkers) {
      const to = routes.get(source.cell)!.find(cell => !reserved.has(cell));
      if (to === undefined) frame.waiting.push(source.cell);
      else {
        reserved.add(to);
        frame.moves.set(source.cell, to);
      }
    }
    seen.add(pieces.map(p => p.cell).join(","));
    const next = pieces.map(p => frame.moves.has(p.cell) ? { ...p, cell: frame.moves.get(p.cell)! } : p);
    if (seen.has(next.map(p => p.cell).join(","))) {
      frame.moves.clear();
      frame.waiting = [];
      frame.stop = "cycle";
      return frames;
    }
    pieces = next;
  }
}

export function duelPressure(results: DuelResult[]) {
  return results.filter(r => r.source.side === "ally").map(({ source }) => {
    const incoming = results.filter(r => r.targets.includes(source));
    const single = incoming.filter(r => r.targets.length === 1).length;
    return { source, single, tied: incoming.length - single, total: incoming.length };
  }).sort((a,b) => b.total - a.total || b.single - a.single || a.source.cell - b.source.cell);
}

export function duelIsTank(piece: Piece) {
  return profiles.get(piece.unitId)?.priority === 0;
}
