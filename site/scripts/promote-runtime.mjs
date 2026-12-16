import { pathToFileURL } from "node:url";
import current from "../data/current-patch.json" with { type: "json" };
import family from "../data/guide-family-stats.json" with { type: "json" };
import trends from "../data/comp-trends.json" with { type: "json" };
import { onlyFastChanges, maxFastBytes, sameFastScope } from "../domain/fast-release.ts";
import { moduleReceipt } from "../domain/data-freshness.ts";
import { candidateData, verifyAutomaticDataLive } from "./verify-automatic-data-live.mjs";

const repository = "Evenstar-tools/tft-comp-notes-public";
const runtime = "edge-runtime";
const api = "https://api.github.com/repos/" + repository;
const receiver = "https://tftnotes.com/api/fast-release";

// Compare the entire difference from the last full deployment, not just HEAD^.
// If an earlier content release was missed it must be included in a full build.
export function deploymentMode(comparison, title) {
  if (comparison.status === "identical") return "unchanged";
  if (comparison.status !== "ahead" || comparison.behind_by !== 0) {
    throw new Error("运行分支与 main 分叉，停止发布");
  }
  const files = comparison.files;
  const normalFast = /^chore\(data\): 刷新 fast 战绩（\d{4}-\d\d-\d\d） \(#\d+\)$/.test(title);
  return normalFast && Array.isArray(files) && files.every(file => file.status === "modified") &&
    onlyFastChanges(files.map(file => file.filename)) ? "fast" : "build";
}

export async function promoteRuntime(env, request = fetch, readback = verifyAutomaticDataLive) {
  if (env.TFT_RUNTIME_BRANCH !== runtime || env.GITHUB_EVENT_NAME !== "push" ||
      env.GITHUB_REPOSITORY !== repository || env.GITHUB_REF !== "refs/heads/main" ||
      !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA ?? "") || !env.TFT_RUNTIME_PUSH_TOKEN) {
    throw new Error("仅允许已启用的公开仓 main 检查发布");
  }
  const head = env.GITHUB_SHA;
  const github = async (path, body) => {
    const response = await request(api + path, {
      method: body ? "PATCH" : "GET", signal: AbortSignal.timeout(20_000), redirect: "error",
      headers: { Authorization: "Bearer " + env.TFT_RUNTIME_PUSH_TOKEN, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (!response.ok) throw new Error("GitHub 分支核对失败 HTTP " + response.status);
    return response.json();
  };
  const latest = async () => (await github("/git/ref/heads/main")).object.sha === head;
  if (!await latest()) return "superseded";
  const comparison = await github("/compare/" + runtime + "..." + head + "?per_page=1");
  const mode = deploymentMode(comparison, env.MAIN_TITLE);
  if (mode === "unchanged") return mode;
  if (!await latest()) return "superseded";
  const body = mode === "fast" ? JSON.stringify({ family, trends }) : "";
  if (mode === "build" || !sameFastScope(family) || "launchTransition" in current && current.launchTransition ||
      Buffer.byteLength(body) > maxFastBytes) {
    const ref = await github("/git/refs/heads/" + runtime, { sha: head, force: false });
    if (ref.object?.sha !== head) throw new Error("运行分支快进未确认");
    return "build";
  }
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(env.TFT_FAST_RELEASE_TOKEN ?? "")) {
    throw new Error("快更凭据无效，保持原批次");
  }
  const expected = candidateData(current, family);
  expected.modules = {
    "guide-family-stats": moduleReceipt("guide-family-stats", family),
    "comp-trends": moduleReceipt("comp-trends", trends),
  };
  const result = await request(receiver, {
    method: "POST", body, signal: AbortSignal.timeout(25_000), redirect: "error",
    headers: { Authorization: "Bearer " + env.TFT_FAST_RELEASE_TOKEN, "Content-Type": "application/json" },
  });
  if (!result.ok || (await result.json()).updatedAt !== family.updatedAt) {
    throw new Error("快更提交未确认 HTTP " + result.status + "，请核对在线回执");
  }
  const live = await readback(expected, { timeoutMs: 120_000, intervalMs: 10_000 });
  if (!live.ok) throw new Error("快更正式域名读回不一致，请核对缓存及批次");
  return live.state === "superseded" ? live.state : mode;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  promoteRuntime(process.env).then(mode => console.log("发布路径", mode)).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
