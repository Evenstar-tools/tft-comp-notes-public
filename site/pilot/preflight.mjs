import { changesPath, preflight, scope } from "../domain/position-pilot.ts";
import { candidate } from "./base.mjs";

export async function inspectBoard(publicOrigin, request = fetch, board = null) {
  board ??= await candidate();
  const response = await request(publicOrigin + changesPath, {
    credentials: "omit", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) throw Error("无法核对已发布站位，保持当前版本。");
  const { change } = await response.json();
  if (change !== null && (!change || !Number.isSafeInteger(change.version) || change.version < 1 || change.scope !== scope))
    throw Error("公开变更清单与试点棋盘不匹配。");
  return { scope, version: change?.version ?? 0, status: preflight(board.team, change, board.sheet) };
}

// Check the public head again after staging. A newer version requires a fresh comparison.
export async function checkCutover(origin, stage, request = fetch, board = null) {
  const before = await inspectBoard(origin, request, board);
  if (before.status === "conflict") throw Error("站位与候选底稿冲突，暂停切换。");
  await stage();
  const after = await inspectBoard(origin, request, board);
  if (after.version !== before.version || after.status !== before.status) throw Error("核对期间又有发布，请重新对账。");
  return after;
}
