/** Board order, front left first. Each cell is [samples, historical win rate in ‰]. */
export interface PositionStats {
  set: string;
  updated: number;
  units: Record<string, (number[] | null)[]>;
}

export function positionHints(row: PositionStats["units"][string]) {
  const total = row.reduce((sum, cell) => sum + (cell?.[0] ?? 0), 0);
  return row.map(cell => {
    if (!cell || !total) return null;
    const [samples, winsPerThousand] = cell;
    const frequency = samples / total * 100;
    return {
      samples,
      share: frequency < .1 ? "<0.1%" : frequency.toFixed(1) + "%",
      win: samples < 100 ? "—" : (winsPerThousand / 10).toFixed(1) + "%",
      heat: frequency >= 10 ? "high" : frequency >= 1 ? "medium" : "low",
    };
  });
}
