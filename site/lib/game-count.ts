export function formatGameCount(games: number): string {
  if (!Number.isFinite(games)) return "0";
  const value = Math.round(games);
  if (Math.abs(value) < 1000) return String(value);
  const k = Math.round(value / 100) / 10;
  return k.toFixed(1).replace(/\.0$/, "") + "K";
}
