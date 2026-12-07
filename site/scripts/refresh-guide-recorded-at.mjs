import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const indexPath = new URL("../data/guide-recorded-at.json", import.meta.url);
const previewPath = "site/data/public-preview.json";
const rerollPath = "site/data/s19-reroll-boards.json";

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, ""));
}

function git(args, input) {
  const result = spawnSync("git", args, { cwd: root, input, maxBuffer: 192 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.toString("utf8").trim() || "无法读取 Git 历史");
  return result.stdout;
}

function authoredBoards(preview) {
  return new Map((preview.sections ?? []).flatMap(section => {
    if (section.kind === "category") return [];
    const teams = new Map([...(section.team ? [section.team] : []), ...(section.teams ?? [])].map(team => [team.id, team]));
    const boards = [...teams.values()].filter(team => team.id && team.pieces?.length).map(team => team.id);
    return boards.length ? [[section.id, boards]] : [];
  }));
}

function generatedBoards(guides) {
  return new Map(guides.map(guide => [guide.sectionId, guide.stages.filter(stage => stage.teamId && stage.pieces?.length)
    .map(({ teamId, parentTeamId }) => ({ teamId, parentTeamId }))]));
}

function currentBoards(authored, generated) {
  return new Map([...authored].map(([sectionId, original]) => {
    const boards = new Set(original);
    for (const { teamId, parentTeamId } of generated.get(sectionId) ?? []) {
      if (!parentTeamId || boards.has(parentTeamId)) boards.add(teamId);
    }
    return [sectionId, boards];
  }));
}

function liveWorktreeBoards() {
  return currentBoards(authoredBoards(readJson(new URL("../data/public-preview.json", import.meta.url))),
    generatedBoards(readJson(new URL("../data/s19-reroll-boards.json", import.meta.url))));
}

function readIndex() {
  let entries;
  try {
    entries = readJson(indexPath);
  } catch (error) {
    if (error.code === "ENOENT") return new Map();
    throw error;
  }
  const iso = value => typeof value === "string" && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  return new Map(Object.entries(entries).map(([sectionId, entry]) => {
    if (!entry || !iso(entry.recordedAt)) throw new Error(`攻略录入时间无效 · ${sectionId}`);
    const { strategyUpdatedAt } = entry;
    if (strategyUpdatedAt !== undefined && (!iso(strategyUpdatedAt) || strategyUpdatedAt < entry.recordedAt)) {
      throw new Error(`攻略打法更新时间无效 · ${sectionId}`);
    }
    const boards = new Map(Object.entries(entry.boards ?? {}));
    for (const [boardId, at] of boards) {
      if (!iso(at) || at < entry.recordedAt) throw new Error(`棋盘录入时间无效 · ${sectionId}/${boardId}`);
    }
    return [sectionId, { recordedAt: entry.recordedAt, strategyUpdatedAt, boards }];
  }));
}

function fillMissing(index, boards, at, initialSections) {
  for (const [sectionId, teamIds] of boards) {
    const current = index.get(sectionId) ?? { recordedAt: at, boards: new Map() };
    index.set(sectionId, current);
    const boardAt = initialSections.has(sectionId) || at < current.recordedAt ? current.recordedAt : at;
    for (const id of teamIds) if (!current.boards.has(id)) current.boards.set(id, boardAt);
  }
}

function gitTimeline(ref) {
  if (git(["rev-parse", "--is-shallow-repository"]).toString().trim() === "true") {
    throw new Error("完整回填需要完整 Git 历史。浅检出可用 --check 校验或 --worktree 增补新录入。");
  }
  const head = git(["rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`]).toString().trim();
  const log = git(["log", "--first-parent", "--reverse", "--format=date %cI", "--raw", "--diff-merges=first-parent",
    "--no-abbrev", "--no-renames", head, "--", previewPath, rerollPath]).toString("utf8");
  const revisions = [];
  let current;
  for (const line of log.split(/\r?\n/)) {
    if (line.startsWith("date ")) {
      current = { at: new Date(line.slice(5)).toISOString(), changes: new Map() };
      revisions.push(current);
    } else if (line.startsWith(":")) {
      const [fields, path] = line.split("\t");
      const blob = fields.split(" ")[3];
      if (path === previewPath || path === rerollPath) current.changes.set(path, /^0+$/.test(blob) ? null : blob);
    }
  }
  return revisions;
}

function readTimelineBoards(timeline) {
  const blobs = new Map(timeline.flatMap(({ changes }) => [...changes].flatMap(([path, ref]) => ref ? [[ref, path]] : [])));
  if (!blobs.size) throw new Error("Git 历史未找到公开阵容快照");
  const stream = git(["cat-file", "--batch"], [...blobs.keys()].join("\n") + "\n");
  const boardBlobs = new Map();
  let offset = 0;
  for (const [ref, path] of blobs) {
    const headerEnd = stream.indexOf(10, offset);
    const header = stream.toString("ascii", offset, headerEnd).split(" ");
    const size = Number(header[2]);
    const end = headerEnd + 1 + size;
    if (headerEnd < 0 || header[0] !== ref || header[1] !== "blob" || !Number.isSafeInteger(size) || stream[end] !== 10) {
      throw new Error(`无法读取 Git 棋盘快照 · ${path}`);
    }
    const data = JSON.parse(stream.toString("utf8", headerEnd + 1, end).replace(/^\uFEFF/, ""));
    boardBlobs.set(ref, path === previewPath ? authoredBoards(data) : generatedBoards(data));
    offset = end + 1;
  }
  return boardBlobs;
}

function fillFromHistory(index, ref) {
  const timeline = gitTimeline(ref);
  const blobs = readTimelineBoards(timeline);
  const latest = new Map();
  const seen = new Set();
  for (const { at, changes } of timeline) {
    for (const [path, blob] of changes) latest.set(path, blobs.get(blob) ?? new Map());
    const boards = currentBoards(latest.get(previewPath) ?? new Map(), latest.get(rerollPath) ?? new Map());
    fillMissing(index, boards, at, new Set([...boards.keys()].filter(sectionId => !seen.has(sectionId))));
    for (const sectionId of boards.keys()) seen.add(sectionId);
  }
}

function verifyCoverage(index, current) {
  const missing = [];
  for (const [sectionId, boards] of current) {
    const saved = index.get(sectionId);
    if (!saved) missing.push(sectionId);
    else for (const id of boards) if (!saved.boards.has(id)) missing.push(`${sectionId}/${id}`);
  }
  if (missing.length) throw new Error(`缺少阵容录入时间 · ${missing.join("、")}。运行脚本 --worktree 补齐。`);
}

function sortedEntries(map) {
  return [...map].sort(([a], [b]) => a.localeCompare(b, "en"));
}

const { values } = parseArgs({ options: { ref: { type: "string" }, worktree: { type: "boolean" }, check: { type: "boolean" } } });
try {
  if ([values.ref, values.worktree, values.check].filter(Boolean).length > 1) throw new Error("--ref、--worktree、--check 请单独使用");
  const index = readIndex();
  if (values.check) {
    verifyCoverage(index, liveWorktreeBoards());
    console.log("阵容录入时间已覆盖当前棋盘。");
  } else {
    if (values.worktree) {
      const boards = liveWorktreeBoards();
      fillMissing(index, boards, new Date().toISOString(), new Set([...boards.keys()].filter(sectionId => !index.has(sectionId))));
    } else {
      fillFromHistory(index, values.ref ?? "HEAD");
    }
    const data = Object.fromEntries(sortedEntries(index).map(([id, entry]) => [id, {
      recordedAt: entry.recordedAt, strategyUpdatedAt: entry.strategyUpdatedAt,
      boards: Object.fromEntries(sortedEntries(entry.boards)),
    }]));
    writeFileSync(indexPath, JSON.stringify(data, null, 2) + "\n", "utf8");
    console.log("已更新阵容录入时间。");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
