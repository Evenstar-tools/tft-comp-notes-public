import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { isDeepStrictEqual, parseArgs } from "node:util";
import { preflightReason, readPublishedFamily, verifyRefreshChanges } from "./check-auto-refresh.mjs";
import { checkUpstream } from "./check-refresh-alerts.mjs";
import { isolationCapacity } from "./refresh-cohort.mjs";
import { describeIsolatedFamily } from "./family-review.mjs";
import { publishedBoardQueryConflict } from "./run-conditional-refresh.mjs";

const repository = process.env.GITHUB_REPOSITORY || process.env.TFT_NOTES_REPOSITORY || "Evenstar-tools/tft-comp-notes-public";
const remoteHome = `https://github.com/${repository}`;
const repoRoot = fileURLToPath(new URL("../../", import.meta.url));
const ciPath = "checks.yml";
const requiredCheck = "domain-tests";
const prFields = [
  "state", "isCrossRepository", "isDraft", "headRefName", "headRefOid", "baseRefName",
  "mergeStateStatus", "statusCheckRollup", "mergedAt", "mergeCommit",
].join(",");

function invoke(command, args, timeout = 45_000) {
  return spawnSync(command, args, {
    cwd: repoRoot,
    encoding: "utf8",
    env: { ...process.env, GH_PROMPT_DISABLED: "1", GIT_TERMINAL_PROMPT: "0", GH_DEBUG: "" },
    timeout,
  });
}

function run(command, args) {
  const result = invoke(command, args);
  if (result.status !== 0) {
    const code = result.error?.code ?? result.signal ?? result.status;
    throw new Error(`${command} ${args.slice(0, 2).join(" ")} 执行失败（${code}）`);
  }
  return result.stdout;
}

const git = (...args) => run("git", args);
const gh = (...args) => run("gh", [...args, "--repo", `github.com/${repository}`]);
const pullRequest = url => JSON.parse(gh("pr", "view", url, "--json", prFields));

export function refreshPrBody({ profile, current, family, bindings, receipt, runUrl }) {
  const { summary, held } = isolationCapacity(family.isolatedBindings ?? [], bindings.rows);
  const isolated = (family.isolatedBindings ?? []).map(row =>
    (held.has(row.clusterId) ? "- 站主暂缓恢复 · " : "- ") + describeIsolatedFamily(row).replace(/\s+/g, " ").replaceAll("@", "＠").replace(/[\\`*_{}\[\]<>]/g, "\\$&"));
  return [
    `本批自动采集 ${profile}。版本 ${current.label}，构建 ${current.build}，采样时间 ${family.updatedAt}。`,
    `采集模块 ${receipt.modules.join("、")}。先核对逐盘查询和正式盘，再按当前主线通过完整 CI 后合并。`,
    isolated.length && ["### 本轮隔离体系", "",
      summary,
      "", ...isolated].join("\n"),
    runUrl && `[采集运行及回执](${runUrl})`,
  ].filter(Boolean).join("\n\n");
}

function verifyRemote() {
  const allowed = new Set([`${remoteHome}.git`, remoteHome, `git@github.com:${repository}.git`]);
  const fetchUrls = git("remote", "get-url", "--all", "origin").trim().split(/\r?\n/);
  const pushUrls = git("remote", "get-url", "--push", "--all", "origin").trim().split(/\r?\n/);
  if (fetchUrls.length !== 1 || pushUrls.length !== 1 ||
      ![...fetchUrls, ...pushUrls].every(url => allowed.has(url))) {
    throw new Error("当前检出的 origin 与允许自动发布的公开仓库不符");
  }
}

function requireCurrentMain(base) {
  const [main] = git("ls-remote", "--exit-code", "origin", "refs/heads/main").trim().split(/\s+/);
  if (main !== base) throw new Error("公开 main 已变化，请用新基线重新采集和校验");
}

function readJson(file) {
  return readFile(file, "utf8").then(text => JSON.parse(text.replace(/^\uFEFF/, "")));
}

export function verifyCandidateChanges(candidate, profile, base, changes) {
  if (candidate.profile !== profile || candidate.base !== base || !Number.isFinite(Date.parse(candidate.collectedAt)) ||
      !isDeepStrictEqual(candidate.changes, changes)) {
    throw new Error("本次采集的配置、基线或改动与候选清单不一致");
  }
}

function measuredBoardPlan(receipt, current) {
  const plan = receipt.onlineBoardQueries;
  if (plan?.build !== current.build || typeof plan.edition !== "string" ||
      ![plan.queued, plan.review, plan.sampled].every(Array.isArray)) {
    throw new Error("候选缺少同构建的线上改盘对账回执");
  }
  return { edition: plan.edition, boards: plan.queued, review: plan.review, sampled: plan.sampled };
}

function assertCandidate(pull, branch, head) {
  if (pull.state !== "OPEN" || pull.isCrossRepository || pull.isDraft ||
      pull.baseRefName !== "main" || pull.headRefName !== branch || pull.headRefOid !== head) {
    throw new Error("候选 PR 状态或提交已变化，停止自动合并");
  }
}

export function hasSuccessfulRequiredCheck(pull, run, head) {
  if (pull.headRefOid !== head || run?.headSha !== head || run.event !== "pull_request" ||
      run.status !== "completed" || run.conclusion !== "success" || !run.url) return false;
  return pull.statusCheckRollup?.some(check => check.name === requiredCheck &&
    check.status === "COMPLETED" && check.conclusion === "SUCCESS" &&
    check.detailsUrl?.startsWith(`${run.url}/job/`)) ?? false;
}

async function waitForChecks(url, branch, head) {
  const deadline = Date.now() + 12 * 60 * 1000;
  do {
    const pull = pullRequest(url);
    assertCandidate(pull, branch, head);
    const runs = JSON.parse(gh("run", "list", "--workflow", ciPath, "--event", "pull_request",
      "--branch", branch, "--commit", head, "--limit", "5",
      "--json", "headSha,headBranch,event,status,conclusion,url"));
    const ci = runs.find(run => run.headSha === head && run.headBranch === branch &&
      run.event === "pull_request");
    if (ci?.status === "completed" && ci.conclusion !== "success") {
      throw new Error(`候选 PR 检查未通过。 ${ci.url}`);
    }
    if (hasSuccessfulRequiredCheck(pull, ci, head) && pull.mergeStateStatus === "CLEAN") return;
    await delay(10_000);
  } while (Date.now() < deadline);
  throw new Error("候选 PR 未在等待时间内获得所需检查和合并状态");
}

async function confirmMerge(url, head) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const pull = pullRequest(url);
    if (pull.state === "MERGED" && pull.headRefOid === head && pull.baseRefName === "main" &&
        pull.mergedAt && pull.mergeCommit?.oid) return pull.mergeCommit.oid;
    await delay(1500);
  }
  throw new Error("GitHub 尚未读回这笔合并");
}

function waitForProduction(receiptPath) {
  const verifier = fileURLToPath(new URL("./verify-automatic-data-live.mjs", import.meta.url));
  const result = invoke(process.execPath, ["--experimental-strip-types", verifier, "--candidate", repoRoot, "--receipt", receiptPath, "--timeout-ms", "420000"], 445_000);
  process.stdout.write(result.stdout ?? "");
  process.stderr.write(result.stderr ?? "");
  if (result.status !== 0) throw new Error("本批已合入 main，正式域名数据仍待核实，见回查结果");
}

async function main() {
  const { values: { profile, candidate } } = parseArgs({ options: {
    profile: { type: "string" }, candidate: { type: "string" },
  } });
  if (!profile || !candidate) throw new Error("自动发布须提供本次采集配置和候选目录");
  verifyRemote();
  const base = git("rev-parse", "HEAD").trim();
  requireCurrentMain(base);

  const manifest = await readJson(join(candidate, "candidate.json"));
  const receiptPath = join(candidate, "receipt.json");
  const receipt = await readJson(receiptPath);
  const current = await readJson(new URL("../data/current-patch.json", import.meta.url));
  const boardPlan = measuredBoardPlan(receipt, current);
  // The collector staged these files for the attachment. Reuse the same
  // allowlist on the working tree before the public commit.
  git("restore", "--staged", "--", ".");
  const changes = verifyRefreshChanges(profile, receiptPath);
  verifyCandidateChanges(manifest, profile, base, changes);
  if (!changes.length) throw new Error("候选附件与待发布的工作树没有对应的数据变更");
  const family = await readJson(new URL("../data/guide-family-stats.json", import.meta.url));
  const bindings = await readJson(new URL("../data/guide-family-map.json", import.meta.url));
  const firstConflict = await publishedBoardQueryConflict(current, boardPlan);
  if (firstConflict) throw new Error(firstConflict + "，需按最新实盘重采");

  const branch = `automation/data-refresh-${Date.now()}-${randomUUID().slice(0, 8)}`;
  const timestamp = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format();
  const title = `chore(data): 刷新 ${profile} 战绩（${timestamp}）`;
  git("switch", "--create", branch);
  git("add", "--", ...changes.map(({ path }) => path));
  git("diff", "--cached", "--check");
  git("commit", "-m", title);
  const head = git("rev-parse", "HEAD").trim();
  const committed = git("diff", "--name-status", "--no-renames", "-z", base, head).split("\0");
  committed.pop();
  if (committed.length !== 2 * changes.length || changes.some(({ path, change }) => {
    const index = committed.indexOf(path);
    return index % 2 !== 1 || committed[index - 1] !== change;
  })) {
    throw new Error("提交包含未经校验的路径或变更类型，已停止推送");
  }
  git("push", "origin", `HEAD:refs/heads/${branch}`);
  console.log(`已推送候选分支 ${remoteHome}/tree/${branch}`);

  const runUrl = /^\d+$/.test(process.env.GITHUB_RUN_ID ?? "") ? `${remoteHome}/actions/runs/${process.env.GITHUB_RUN_ID}` : null;
  const directory = await mkdtemp(join(tmpdir(), "tft-refresh-pr-"));
  let url;
  try {
    const bodyFile = join(directory, "body.md");
    await writeFile(bodyFile, refreshPrBody({ profile, current, family, bindings, receipt, runUrl }), "utf8");
    url = gh("pr", "create", "--base", "main", "--head", branch, "--title", title, "--body-file", bodyFile).trim();
  } finally {
    await rm(join(directory, "body.md"), { force: true });
    await rmdir(directory);
  }
  if (!url.startsWith(`${remoteHome}/pull/`) || !/^\d+$/.test(url.slice(`${remoteHome}/pull/`.length))) {
    throw new Error("创建 PR 后未读到公开仓库的有效入口");
  }
  console.log(`已创建候选 PR ${url}`);
  await waitForChecks(url, branch, head);
  const publishedFamily = readPublishedFamily(base);
  const reason = preflightReason(current, publishedFamily, { upstream: await checkUpstream(current, publishedFamily) });
  if (reason) throw new Error(`候选 PR 已保留，合并前来源条件变化。 ${reason}`);
  const conflict = await publishedBoardQueryConflict(current, boardPlan);
  if (conflict) throw new Error(`${conflict}，已保留候选 PR 待重采。 ${url}`);
  requireCurrentMain(base);
  gh("pr", "merge", url, "--squash", "--match-head-commit", head);
  const merge = await confirmMerge(url, head);
  console.log(`已合并到公开 main ${merge} · ${url}，等待正式域名读回`);
  waitForProduction(receiptPath);
  console.log(`EdgeOne 正式域名回查完成 · ${url}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
