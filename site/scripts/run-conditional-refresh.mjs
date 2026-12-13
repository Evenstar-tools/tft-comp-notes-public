import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as delay } from "node:timers/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath, pathToFileURL } from "node:url";
import { verifyRefreshChanges } from "./check-auto-refresh.mjs";
import { automaticRefreshModules } from "./run-data-refresh.mjs";

const site = fileURLToPath(new URL("../", import.meta.url));
const repo = fileURLToPath(new URL("../../", import.meta.url));
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const defaultProfile = new Date().getUTCHours() < 12 ? "daily" : "fast";
const readData = name => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));

async function readPublicJson(path, fetcher, timeoutMs = 8000) {
  const url = new URL(path, "https://tftnotes.com");
  url.searchParams.set("rum_ignore", "1");
  const read = async () => {
    const response = await fetcher(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (response.status === 404) return null;
    if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { status: response.status });
    return response.json();
  };
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof TypeError || error.name === "TimeoutError" ||
      error.status === 408 || error.status === 429 || error.status >= 500)) throw error;
    await delay(350);
    return read();
  }
}

async function readBoardQueryPlan(current, fetcher) {
  const plan = await readPublicJson("/api/guides/board-query", fetcher);
  if (!plan) throw new Error("线上棋盘重查端点不可用");
  const groups = [plan.boards, plan.review, plan.sampled ?? []];
  if (!groups.every(rows => Array.isArray(rows) && rows.every(row =>
    typeof row?.sectionId === "string" && typeof row.teamId === "string" && typeof row.signature === "string")) ||
    new Set(groups.flat().map(row => row.teamId)).size !== groups.flat().length) {
    throw new Error("线上查询计划格式不符");
  }
  if (plan.seasonId !== current.seasonId || plan.build !== current.build) {
    throw new Error("线上棋盘的构建与本轮不同，等待版本对齐后重查");
  }
  return plan;
}

export async function publishedBoardQueries(current, fetcher = fetch) {
  const plan = await readBoardQueryPlan(current, fetcher);
  for (const row of plan.review) console.warn("线上棋盘待数据复核：" + row.sectionId + "/" + row.teamId);
  return plan;
}

export function awaitsFullLaunchPlacement(current, placement) {
  return current.seasonId === "s19-live" && current.launchTransition === true && placement.sampleStatus === "pending";
}

export async function publishedBoardQueryConflict(current, original, fetcher = fetch) {
  let latest;
  try {
    latest = await readBoardQueryPlan(current, fetcher);
  } catch (error) {
    return "无法复核线上棋盘重查计划：" + error.message;
  }
  if (latest.edition !== original.edition) return "采集期间线上赛季资料已变化";
  const signature = ({ sectionId, signature }) => JSON.stringify([sectionId, signature]);
  for (const [key, label] of [["boards", "重查"], ["review", "复核"], ["sampled", "已采样"]]) {
    const before = new Map((original[key] ?? []).map(row => [row.teamId, signature(row)]));
    const after = new Map((latest[key] ?? []).map(row => [row.teamId, signature(row)]));
    if ([...after.keys()].some(id => !before.has(id))) return "采集期间新增线上棋盘" + label + "项";
    if ([...before.keys()].some(id => !after.has(id))) return "部分棋盘已退出线上" + label + "计划";
    if ([...before].some(([id, value]) => after.get(id) !== value)) return "采集期间线上棋盘签名已变化";
  }
  return null;
}

export async function publishedBoardCatalog(seasonId, build, fetcher = fetch) {
  try {
    const catalog = await readPublicJson("/api/guides/catalog", fetcher, 15_000);
    if (catalog?.seasonId === seasonId && catalog.build === build &&
        Array.isArray(catalog.boards) && catalog.boards.some(board => board.edition === seasonId)) return catalog;
    console.warn("线上攻略目录缺失、格式无效或与采集赛季、构建不一致");
  } catch (error) {
    console.warn("线上攻略目录读取失败：" + error.message);
  }
  return null;
}

function run(command, args, { cwd = site, allowSkip = false } = {}) {
  // npm.cmd needs cmd.exe on Windows. Its arguments below are fixed literals.
  const result = spawnSync(command, args, {
    cwd,
    stdio: "inherit",
    shell: process.platform === "win32" && command === npm,
  });
  if (result.error) throw result.error;
  if (allowSkip && result.status === 2) return false;
  if (result.status !== 0) throw new Error(command + " 执行失败（退出状态 " + result.status + "）");
  return true;
}

export function requireCleanCheckout(cwd = repo) {
  // npm ci clears node_modules, including the target of a Windows junction.
  if (lstatSync(join(cwd, "site", "node_modules"), { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error("site/node_modules 是目录链接，已停止安装。请在不共享依赖的独立工作树运行采集。");
  }
  const result = spawnSync("git", ["status", "--porcelain", "--untracked-files=all"], {
    cwd,
    encoding: "utf8",
  });
  if (result.status !== 0 || result.stdout.trim()) {
    throw new Error("自动更新需要干净的独立检出，已停止");
  }
}

export function writeReviewCandidate({ profile, receipt, output, changes, cwd = repo }) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
  const directory = resolve(output);
  mkdirSync(directory, { recursive: true });
  if (readdirSync(directory).length) throw new Error("候选输出目录需要为空");
  const base = git("rev-parse", "HEAD").trim();
  git("add", "--", ...changes.map(({ path }) => path));
  git("diff", "--cached", "--check");
  const staged = git("diff", "--cached", "--name-status", "--no-renames", "-z").split("\0");
  staged.pop();
  if (staged.length !== 2 * changes.length || changes.some(({ path, change }) => {
    const index = staged.indexOf(path);
    return index % 2 !== 1 || staged[index - 1] !== change;
  })) throw new Error("暂存文件与采集回执核准的改动不符");

  git("diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-renames", "--full-index", "--binary",
    "--output=" + join(directory, "candidate.patch"));
  writeFileSync(join(directory, "candidate.json"),
    JSON.stringify({ base, profile, collectedAt: new Date().toISOString(), changes }, null, 2) + "\n", "utf8");
  copyFileSync(receipt, join(directory, "receipt.json"));
  console.log("已生成本地验收候选：" + directory);
}

async function main() {
  const { values } = parseArgs({ options: {
    profile: { type: "string", default: defaultProfile },
    "dry-run": { type: "boolean" },
    archive: { type: "boolean" },
    output: { type: "string" },
  } });
  const { profile } = values;
  const archive = values.archive || profile === "daily";
  automaticRefreshModules(profile, { archive });
  if (!values["dry-run"]) requireCleanCheckout();

  const tempDir = mkdtempSync(join(tmpdir(), "tft-refresh-"));
  const reportPath = join(tempDir, "upstream.json");
  const receipt = join(tempDir, "collected.json");
  const dailySummary = join(tempDir, "daily-summary.md");
  const boardQueryPath = join(tempDir, "board-queries.json");
  const catalogPath = join(tempDir, "catalog.json");
  const upstreamIsAligned = () => {
    run(process.execPath, ["scripts/check-refresh-alerts.mjs", "--check-upstream", "--dot", "--json-out", reportPath]);
    return run(process.execPath, ["scripts/check-auto-refresh.mjs", "preflight", "--report", reportPath], { allowSkip: true });
  };
  try {
    const aligned = upstreamIsAligned();
    const refresh = ["scripts/run-data-refresh.mjs", "--profile", profile, ...(archive ? ["--archive"] : [])];
    if (values["dry-run"]) {
      run(process.execPath, [...refresh, "--dry-run"]);
      console.log(aligned ? "结果：采集计划预览完成" : "结果：采集计划预览完成，上游条件待核，本轮未采集");
      return;
    }
    if (!aligned) {
      console.log("结果：上游条件待核，本轮未采集");
      return;
    }

    run(npm, ["ci", "--ignore-scripts", "--no-audit", "--no-fund"]);
    const current = readData("current-patch");
    const [boardQueries, catalog] = await Promise.all([
      publishedBoardQueries(current),
      publishedBoardCatalog(readData("season").id, current.build),
    ]).catch(error => {
      // A failed GET before collection leaves no data. Never mark schema, scope or post-collection failures retryable.
      if (process.env.GITHUB_OUTPUT && (error.name === "TimeoutError" || error.cause?.code === "ECONNRESET" ||
          error.cause?.code === "ETIMEDOUT" || error.cause?.code === "EAI_AGAIN" ||
          error.status === 408 || error.status === 429 || error.status >= 500)) {
        appendFileSync(process.env.GITHUB_OUTPUT, "network_interrupted=true\n", "utf8");
      }
      throw error;
    });
    const deferBoardQueries = profile === "fast" && boardQueries.boards.length > 0 &&
      awaitsFullLaunchPlacement(current, readData("guide-placement"));
    if (deferBoardQueries) {
      console.log("正式服首份完整逐盘战绩待采集，线上改盘查询保留到完整日更");
    } else if (boardQueries.boards.length) {
      writeFileSync(boardQueryPath, JSON.stringify(boardQueries), "utf8");
      refresh.push("--board-queries", boardQueryPath);
    }
    if (catalog) {
      writeFileSync(catalogPath, JSON.stringify(catalog), "utf8");
      refresh.push("--catalog", catalogPath);
    } else {
      if (boardQueries.boards.length || boardQueries.review.length || boardQueries.sampled?.length) {
        throw new Error("线上有已编辑棋盘，无法核对同构建目录，本轮未生成候选");
      }
      console.warn("当前无需核对线上编辑盘，使用仓库攻略目录");
      run(process.execPath, ["scripts/export-family-catalog.mjs"]);
    }
    run(process.execPath, [...refresh, "--receipt", receipt]);
    const changes = verifyRefreshChanges(profile, receipt);
    if (changes.length) {
      run(npm, ["run", "verify:public"]);
      run(npm, ["run", "data:verify"]);
    }
    if (!upstreamIsAligned()) {
      console.log("结果：已完成采集，上游条件变化，本轮保留生产批次");
      return;
    }
    const conflict = await publishedBoardQueryConflict(current, boardQueries);
    if (conflict) {
      console.log("结果：" + conflict + "，本轮保留生产批次");
      return;
    }
    if (archive) {
      run(process.execPath, ["scripts/check-refresh-alerts.mjs", "--main-suggestions", "--profile", profile,
        "--refresh-outcome", "success", "--summary-out", dailySummary]);
      const summary = readFileSync(dailySummary, "utf8");
      console.log(summary);
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary, "utf8");
    }
    if (!changes.length) {
      console.log("结果：所选模块已采集和核验，本轮快照未变化");
      return "unchanged";
    }
    const collected = JSON.parse(readFileSync(receipt, "utf8"));
    collected.onlineBoardQueries = {
      build: boardQueries.build,
      edition: boardQueries.edition,
      queued: boardQueries.boards.map(({ sectionId, teamId, signature }) => ({ sectionId, teamId, signature })),
      ...(deferBoardQueries && { deferredUntilDaily: true }),
      review: boardQueries.review,
      sampled: boardQueries.sampled ?? [],
    };
    writeFileSync(receipt, JSON.stringify(collected, null, 2) + "\n", "utf8");
    const output = values.output ?? join(site, "outputs", "data-review", new Date().toISOString().replace(/[:.]/g, "-"));
    writeReviewCandidate({ profile, receipt, output, changes });
    return "candidate";
  } finally {
    rmSync(reportPath, { force: true });
    rmSync(receipt, { force: true });
    rmSync(dailySummary, { force: true });
    rmSync(boardQueryPath, { force: true });
    rmSync(catalogPath, { force: true });
    rmdirSync(tempDir);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(result => {
    if (result && process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT, `collected=true\ncandidate=${result === "candidate"}\n`, "utf8");
    }
  }).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
