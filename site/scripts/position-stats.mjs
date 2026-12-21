import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { refreshCohort } from "./refresh-cohort.mjs";

const source = "https://api-hc.metatft.com/tft-stat-api/positions";
const data = new URL("../data/", import.meta.url);
const read = async file => JSON.parse((await readFile(file, "utf8")).replace(/^\uFEFF/, ""));

// The source has no patch, rank or team filter. Keep it out of the ranked sample.
export function positionRefreshEnabled(profile, cohort) {
  return (profile === "daily" || profile === "all") && !cohort?.pbe;
}

export function compactPositions({ updated, positions }, mapping) {
  const ids = new Map(Object.entries(mapping.units).map(([id, code]) => [code, id]));
  const units = Object.fromEntries(Object.keys(mapping.units).sort().map(id => [id, Array(28).fill(null)]));
  for (const { unit, position, count, win_rate } of positions) {
    const id = ids.get(unit);
    if (!id) continue;
    if (!/^cell_([1-9]|1\d|2[0-8])$/.test(position) || !Number.isFinite(win_rate) || win_rate < 0 || win_rate > 1) {
      throw new Error("站位编号或胜率无效 " + id);
    }
    // MetaTFT starts at back left. Our board starts at front left.
    const index = Number(position.slice(5)) - 1;
    const slot = (3 - Math.floor(index / 7)) * 7 + index % 7;
    if (units[id][slot]) throw new Error("重复站位 " + id);
    units[id][slot] = [count, Math.round(win_rate * 1000)];
  }
  return { set: mapping.set, updated, units };
}

export function verifyPositions(snapshot, mapping, cohort, previous, now = Date.now()) {
  const { set, updated, units } = snapshot;
  if (cohort.pbe || set !== cohort.set || set !== mapping.set ||
      Object.keys(snapshot).sort().join() !== "set,units,updated" ||
      !Number.isSafeInteger(updated) || updated > now + 300_000 || now - updated > 7 * 86400_000 ||
      (previous?.set === set && updated <= previous.updated)) throw new Error("站位赛季或采样时间异常");
  const ids = Object.keys(mapping.units);
  if (!ids.length || Object.keys(units).length !== ids.length) throw new Error("站位英雄覆盖异常");
  let cells = 0;
  for (const id of ids) {
    const row = units[id];
    if (!Array.isArray(row) || row.length !== 28 || !row.some(Boolean)) throw new Error("缺少英雄站位 " + id);
    for (const cell of row) {
      if (cell === null) continue;
      if (!Array.isArray(cell) || cell.length !== 2 || !Number.isSafeInteger(cell[0]) || cell[0] < 1 ||
          !Number.isInteger(cell[1]) || cell[1] < 0 || cell[1] > 1000) throw new Error("站位样本无效 " + id);
      cells++;
    }
  }
  if (cells < ids.length * 28 * .9) throw new Error("站位数据大面积缺失");
}

export async function refreshPositions(cohort, { directory = data, request = fetch } = {}) {
  const file = new URL("position-stats.json", directory);
  const staging = new URL(file.href + "." + process.pid + ".tmp");
  try {
    const mapping = await read(new URL("conditional-gear-unit-ids.json", directory));
    const previous = await read(file).catch(error => {
      if (error.code !== "ENOENT") throw error;
    });
    const response = await request(source, { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error("MetaTFT HTTP " + response.status);
    const snapshot = compactPositions(await response.json(), mapping);
    if (previous?.set === snapshot.set && previous.updated === snapshot.updated) return;
    verifyPositions(snapshot, mapping, cohort, previous);
    // One line per unit keeps the daily diff readable.
    const lines = Object.entries(snapshot.units).map(([id, row]) => "    " + JSON.stringify(id) + ": " + JSON.stringify(row));
    const text = `{\n  "set": ${JSON.stringify(snapshot.set)},\n  "updated": ${snapshot.updated},\n  "units": {\n${lines.join(",\n")}\n  }\n}\n`;
    await writeFile(staging, text, { encoding: "utf8", flag: "wx" });
    await rename(staging, file);
    console.log("已更新 MetaTFT 站位参考", lines.length, new Date(snapshot.updated).toISOString());
    return snapshot.updated;
  } catch (error) {
    await rm(staging, { force: true });
    console.warn("站位参考未更新，保留原数据 · " + error.message);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const cohort = refreshCohort(await read(new URL("current-patch.json", data)));
  if (!cohort.pbe) await refreshPositions(cohort);
}
