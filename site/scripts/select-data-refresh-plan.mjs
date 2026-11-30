import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { refreshCohort } from "./refresh-cohort.mjs";

const hour = 60 * 60 * 1000;
const launchCron = "37 * * * *";
const launchOffsets = [12, 8, 4];
const regularSchedules = new Map([
  ...[1, 7, 13, 19].map(at => [`17 ${at} * * *`, "fast"]),
  ["53 2 * * *", "daily"],
]);

export function selectDataRefreshPlan({ event, schedule, dispatchProfile, current, family, now = Date.now() }) {
  if (event === "workflow_dispatch") {
    if (!["fast", "daily", "all"].includes(dispatchProfile)) throw new Error("未知采集配置");
    return { profile: dispatchProfile };
  }
  const regular = regularSchedules.get(schedule);
  if (event !== "schedule" || (!regular && schedule !== launchCron)) throw new Error("未知定时任务入口");
  const regularPlan = regular ? { profile: regular } : {};
  const effective = Date.parse(current.effectiveAt);
  const hoursSinceLaunch = (now - effective) / hour;
  if (current.launchTransition !== true || !Number.isFinite(hoursSinceLaunch)) return regularPlan;
  const cohort = refreshCohort(current);
  if (cohort.pbe || cohort.bPatch) return regularPlan;
  if (hoursSinceLaunch < 4) return {};
  const offsets = launchOffsets.filter(offset => hoursSinceLaunch >= offset);
  if (family.sampleStatus === "pending" || !cohort.queueMatches(family.queue) || family.set !== cohort.set ||
      !Number.isSafeInteger(family.model)) {
    return { reason: `${offsets.toReversed().map(offset => "+" + offset + "h").join("、")} 等待人工验收首批正式服体系与模型基线` };
  }
  return {
    launchWindows: offsets.map(offset => ({
      profile: offset === 12 ? "daily" : "fast",
      launchKey: `${current.seasonId}/${cohort.version}/${cohort.build}/${new Date(effective).toISOString()}/+${offset}h`,
      windowStart: effective + offset * hour,
    })),
    fallback: hoursSinceLaunch >= 16 ? regularPlan : {},
  };
}

const completionName = key => `Verified launch data ${key}`;

export async function pendingLaunchWindow(windows, { repository, token, fetcher = fetch }) {
  if (!windows.length) return;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !token) throw new Error("缺少读取 GitHub Actions 的权限");
  const endpoint = `https://api.github.com/repos/${repository}/actions`;
  const headers = { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` };
  async function read(url) {
    const response = await fetcher(url, { headers, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`读取 GitHub Actions 记录失败（${response.status}）`);
    return response.json();
  }
  const pending = new Map(windows.map(window => [completionName(window.launchKey), window]));
  const firstDueAt = Math.min(...windows.map(window => window.windowStart));
  const query = new URLSearchParams({ event: "schedule", branch: "main", status: "success",
    created: ">=" + new Date(firstDueAt).toISOString(), per_page: "100" });
  for (let page = 1; pending.size; page++) {
    query.set("page", String(page));
    const { workflow_runs: runs } = await read(`${endpoint}/workflows/data-refresh.yml/runs?${query}`);
    // Concurrency serializes collection, but lookup need not wait one HTTP request per historical run.
    for (let start = 0; start < runs.length && pending.size; start += 6) {
      const jobsByRun = await Promise.all(runs.slice(start, start + 6).map(run =>
        read(`${endpoint}/runs/${run.id}/jobs?filter=all&per_page=100`)));
      for (const { jobs } of jobsByRun) {
        for (const step of jobs.flatMap(job => job.steps ?? [])) {
          const window = pending.get(step.name);
          if (window && step.conclusion === "success" && Date.parse(step.completed_at) >= window.windowStart) {
            pending.delete(step.name);
          }
        }
      }
    }
    if (runs.length < 100) break;
  }
  return pending.values().next().value;
}

async function main() {
  const read = name => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
  const { GITHUB_EVENT_NAME, SCHEDULE, DISPATCH_PROFILE, GITHUB_REPOSITORY, LAUNCH_READ_TOKEN, GITHUB_OUTPUT } = process.env;
  const schedule = selectDataRefreshPlan({ event: GITHUB_EVENT_NAME, schedule: SCHEDULE, dispatchProfile: DISPATCH_PROFILE,
    current: read("current-patch"), family: read("guide-family-stats") });
  if (schedule.reason) console.log(schedule.reason);
  const plan = schedule.launchWindows
    ? (await pendingLaunchWindow(schedule.launchWindows, { repository: GITHUB_REPOSITORY, token: LAUNCH_READ_TOKEN })) ?? schedule.fallback
    : schedule;
  if (!plan.profile) return;
  if (plan.launchKey) console.log(`采集未完成的开服档 ${plan.launchKey}，实际采样时间见本次回执`);
  appendFileSync(GITHUB_OUTPUT, `profile=${plan.profile}\n` +
    (plan.launchKey ? `launch_marker=${completionName(plan.launchKey)}\n` : ""), "utf8");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
