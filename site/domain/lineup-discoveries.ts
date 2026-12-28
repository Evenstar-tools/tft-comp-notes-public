import type { Season } from "./types.ts";
import { traitCounts } from "./team.ts";

export interface MatchExample {
  name: string;
  rank: string;
  region: string;
  at: string;
  placement: number;
  matchId: string;
  url: string;
  units: { id: string; name: string; stars: number; items: string[] }[];
  lobby?: { placement: number; level: number; units: string[] }[];
}

export interface ScoutSample {
  games: number;
  mean: number | null;
  top4: number | null;
  url: string;
  units: string[];
}

export interface LineupClue {
  id: string;
  level: number;
  kind: string;
  name: string;
  guide: string | null;
  guideUrl: string | null;
  roster: string[];
  original: string[];
  out: string[];
  into: string[];
  change: string;
  playerCount: number;
  games: number;
  lobbies: number;
  recent: { playerCount: number };
  firstSeen: string;
  latestSeen: string;
  firstDetected: string;
  truncated: boolean;
  verdict: string;
  note: string;
  gearChanges: string[];
  examples: MatchExample[];
  stats: { core: ScoutSample; variant: ScoutSample; original: ScoutSample | null };
  source: string;
}

export function rosterKey(ids: string[]) {
  return [...ids].sort().join("|");
}

// The published catalog can change independently of the last high-rank capture.
export function unlistedClues(rows: LineupClue[], published: string[][]) {
  const known = new Set(published.map(rosterKey));
  return rows.filter(row => row.examples.length && !known.has(rosterKey(row.examples[0].units.map(unit => unit.id))));
}

// Compare natural breakpoints only. End-of-game emblems and K/DA star totals
// cannot be inferred from the two rosters.
export function scoutingTraits(season: Season, before: string[], after: string[]) {
  const units = new Map(season.units.map(u => [u.name, u.id]));
  const levels = (roster: string[]) => {
    const pieces = roster.flatMap((name, position) => {
      const unitId = units.get(name);
      return unitId ? [{ unitId, instanceId: unitId, stars: 1 as const, items: [], position }] : [];
    });
    return new Map(traitCounts(pieces, season.units, season.traits, season.items)
      .filter(t => t.active && !t.dynamic && t.countMode !== "stars").map(t => [t.name, t.level]));
  };
  const a = levels(before);
  const b = levels(after);
  return [...new Set([...b.keys(), ...a.keys()])].flatMap(name => {
    const from = a.get(name) ?? 0;
    const to = b.get(name) ?? 0;
    if (from === to) return [];
    if (!before.length) return [to + " " + name];
    return [name + " " + (from && to ? from + " → " + to : to ? "开 " + to : "关闭")];
  });
}
