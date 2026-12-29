// One raw threshold for the owner and the recommendation slate. Never use a rounded display rate.
export const priorityTopFourRate = 0.60;
export const priorityMinGames = 500;

export function hasPriorityTopFour(games: number, rate?: number) {
  return Number.isSafeInteger(games) && games >= priorityMinGames &&
    typeof rate === "number" && rate >= priorityTopFourRate && rate <= 1;
}
