import { appendFileSync, readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { refreshCohort } from "./refresh-cohort.mjs";

const hour = 60 * 60 * 1000;
const launchOffsets = [12, 8, 4];
export const regularSchedules = new Map([
  ["0 12 * * *", "fast"],  // 20:00 Asia/Shanghai
  ["0 0 * * *", "daily"],  // 08:00 Asia/Shanghai
]);

// The UTC slot stays the same for automatic and exact-slot dispatches.
export function regularRefreshSlot({ schedule, dispatchSlot, dispatchProfile, now = Date.now() }) {
  if (dispatchSlot === "auto") {
    return [...regularSchedules]
      .filter(([, profile]) => profile === dispatchProfile)
      .map(([schedule]) => regularRefreshSlot({ schedule, now }))
      .filter(slot => !slot.expired)
      .sort((a, b) => b.start - a.start)[0];
  }
  if (dispatchSlot) {
    const time = new Date(dispatchSlot);
    if (!Number.isFinite(+time) || time.toISOString().slice(0, 16) + "Z" !== dispatchSlot) {
      throw new Error("无效 UTC 采集档位");
    }
    schedule = `${time.getUTCMinutes()} ${time.getUTCHours()} * * *`;
    if (!regularSchedules.has(schedule) || regularSchedules.get(schedule) !== dispatchProfile) {
      throw new Error("档位与采集配置不匹配");
    }
  }
  if (!regularSchedules.has(schedule)) return;
  const [minute, at] = schedule.split(" ").map(Number);
  const start = new Date(dispatchSlot || now);
  start.setUTCHours(at, minute, 0, 0);
  if (!dispatchSlot && start.getTime() > now) start.setUTCDate(start.getUTCDate() - 1);
  const age = now - start.getTime();
  return { schedule, key: start.toISOString().slice(0, 16) + "Z", start: +start,
    expired: age < 0 || age >= 45 * 60000 };
}

export function selectDataRefreshPlan({ dispatchProfile, regularSlot = false, current, family, now = Date.now() }) {
  if (!["fast", "daily", "all", "launch"].includes(dispatchProfile)) throw new Error("未知采集配置");
  const regularPlan = dispatchProfile === "launch" ? {} : { profile: dispatchProfile };
  if (dispatchProfile !== "launch" && !regularSlot) return regularPlan;
  const setup = launchSetup(current);
  if (!setup) return regularPlan;
  const { effective, cohort } = setup;
  const hoursSinceLaunch = (now - effective) / hour;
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

function launchSetup(current) {
  const effective = Date.parse(current.effectiveAt);
  if (current.launchTransition !== true || !Number.isFinite(effective)) return;
  const cohort = refreshCohort(current);
  if (!cohort.pbe && !cohort.bPatch) return { effective, cohort };
}

export function launchClockStarts(current, now = Date.now()) {
  const setup = launchSetup(current);
  if (!setup) return [];
  const retryMinutes = [0, 30, 60];
  const due = launchOffsets.map(offset => setup.effective + offset * hour);
  const next = due.flatMap(window => retryMinutes.map(minutes => window + minutes * 60_000)).filter(at => at > now);
  if (due.some(at => at <= now)) next.push(now + 60_000);
  return [...new Set(next)].sort((a, b) => a - b);
}

const completionName = key => `Verified launch data ${key}`;
const regularMarker = key => `Regular refresh slot ${key}`;

export async function regularSlotClaimed(slot, api) {
  const pending = await pendingMarkedWindow([{ windowStart: slot.start }], api,
    () => regularMarker(slot.key), false);
  return !pending;
}

async function requireInterruptedSlot(slot, { repository, token, runId, fetcher = fetch }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !token || !/^\d+$/.test(runId)) throw new Error("缺少核实续跑所需的运行信息");
  const read = async path => {
    const response = await fetcher(`https://api.github.com/repos/${repository}/actions/${path}`, {
      headers: { Accept: "application/vnd.github+json", Authorization: "Bearer " + token }, signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw new Error("无法核实原档，不续跑");
    return response.json();
  };
  const query = new URLSearchParams({ branch: "main", created: ">=" + new Date(slot.start).toISOString(), per_page: "100" });
  const list = await read("workflows/data-refresh.yml/runs?" + query);
  if (list.total_count !== list.workflow_runs.length) throw new Error("运行记录不完整，不续跑");
  const claims = [];
  for (const run of list.workflow_runs) {
    if (String(run.id) === String(runId) && run.run_attempt === 1) continue;
    if (run.status !== "completed") throw new Error("仍有在途任务，不续跑");
    const result = await read(`runs/${run.id}/jobs?filter=all&per_page=100`);
    if (result.total_count !== result.jobs.length) throw new Error("步骤记录不完整，不续跑");
    for (const job of result.jobs) {
      if (job.name !== "refresh") continue;
      if (!Array.isArray(job.steps)) throw new Error("缺少原档步骤，不续跑");
      const success = name => job.steps.some(step => step.name === name && step.conclusion === "success");
      if (success("Collect verified data for local review") || success("Upload data candidate") || success("记录常规档有效回执")) {
        throw new Error("本档窗口已有采集或回执，不续跑");
      }
      if (success(regularMarker(slot.key))) claims.push(job);
    }
  }
  const job = claims[0];
  const setupFailed = job?.steps.some(step => ["Install Python collector dependencies", "Install Playwright Chromium"].includes(step.name)
    && ["failure", "cancelled"].includes(step.conclusion));
  const networkFailed = job?.steps.some(step => step.name === "采集前网络中断" && step.conclusion === "success");
  if (claims.length !== 1 || !["failure", "cancelled"].includes(job.conclusion) || !(setupFailed || networkFailed)) {
    throw new Error("只允许安装或采集前网络中断的已领取档位续跑一次，门禁失败须人工复核");
  }
}

export async function planRegularSlot({ dispatchSlot, dispatchProfile, now, recover = false }, api) {
  if (recover && (!dispatchSlot || dispatchSlot === "auto")) throw new Error("受控续跑须指定明确 UTC 原档");
  if (dispatchSlot === "auto" && dispatchProfile === "launch") return {};
  const slot = regularRefreshSlot({ dispatchSlot, dispatchProfile, now });
  if (!slot) return dispatchSlot === "auto" ? { notice: "当前没有处于 45 分钟窗口内的常规采集档位，跳过本次派发" } : {};

  if (recover) {
    if (slot.expired) throw new Error("已超过 45 分钟续跑窗口");
    await requireInterruptedSlot(slot, api);
    return { slot };
  }
  if (await regularSlotClaimed(slot, api)) {
    return { notice: `${slot.key} 已派采，同一档仅执行一次` };
  }
  if (slot.expired) throw new Error(`已错过 ${slot.key} 的采集窗口，此档无准时派采记录`);
  return { slot };
}

export function pendingLaunchWindow(windows, api) {
  return pendingMarkedWindow(windows, api, window => completionName(window.launchKey), true);
}

async function resolveLaunchPlan(plan, api) {
  return plan.launchWindows ? (await pendingLaunchWindow(plan.launchWindows, api)) ?? plan.fallback : plan;
}

export async function readLaunchClock({ repository, token, now = Date.now(), windowsOnly = false, fetcher = fetch }) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !token) throw new Error("缺少读取公开主线的权限");
  const read = async name => {
    const res = await fetcher(`https://api.github.com/repos/${repository}/contents/site/data/${name}.json?ref=main`, {
      headers: { Accept: "application/vnd.github.raw+json", Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`读取公开主线的 ${name} 失败（HTTP ${res.status}）`);
    return res.json();
  };
  const current = await read("current-patch");
  if (windowsOnly) return launchClockStarts(current, now);
  const request = { dispatchProfile: "launch", current, now };
  if (!selectDataRefreshPlan({ ...request, family: {} }).reason) return null;
  const family = await read("guide-family-stats");
  const plan = await resolveLaunchPlan(selectDataRefreshPlan({ ...request, family }), { repository, token, fetcher });
  return plan.launchKey ? { key: plan.launchKey, profile: plan.profile } : null;
}

async function pendingMarkedWindow(windows, { repository, token, fetcher = fetch }, markerFor, successfulOnly) {
  if (!windows.length) return;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository) || !token) throw new Error("缺少读取 GitHub Actions 的权限");
  const endpoint = `https://api.github.com/repos/${repository}/actions`;
  const headers = { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}` };
  async function read(url) {
    const response = await fetcher(url, { headers, signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error(`读取 GitHub Actions 记录失败（${response.status}）`);
    return response.json();
  }
  const pending = new Map(windows.map(window => [markerFor(window), window]));
  const firstDueAt = Math.min(...windows.map(window => window.windowStart));
  const query = new URLSearchParams({ branch: "main",
    created: ">=" + new Date(firstDueAt).toISOString(), per_page: "100" });
  if (successfulOnly) query.set("status", "success");
  for (let page = 1; pending.size; page++) {
    query.set("page", String(page));
    const { workflow_runs: runs } = await read(`${endpoint}/workflows/data-refresh.yml/runs?${query}`);
    // Concurrency serializes collection, but lookup need not wait one HTTP request per historical run.
    for (let start = 0; start < runs.length && pending.size; start += 6) {
      const jobsByRun = await Promise.all(runs.slice(start, start + 6).map(run =>
        read(`${endpoint}/runs/${run.id}/jobs?filter=all&per_page=100`)));
      for (const { jobs } of jobsByRun) {
        for (const job of jobs) {
          for (const step of job.steps ?? []) {
            const window = pending.get(step.name);
            if (window && step.conclusion === "success" && Date.parse(step.completed_at) >= window.windowStart) {
              pending.delete(step.name);
            }
          }
        }
      }
    }
    if (runs.length < 100) break;
  }
  return pending.values().next().value;
}

async function main() {
  const mode = process.argv[2];
  if (mode === "--clock-launch" || mode === "--clock-windows") {
    const [, , , repository, at, ghPath = "gh"] = process.argv;
    const now = Date.parse(at);
    if (!Number.isFinite(now)) throw new Error("无效的 Windows UTC 检查时间");
    const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN ||
      spawnSync(ghPath, ["auth", "token"], { windowsHide: true, encoding: "utf8", timeout: 3000 }).stdout?.trim();
    const clock = await readLaunchClock({ repository, token, now, windowsOnly: mode === "--clock-windows" });
    console.log(JSON.stringify(clock));
    return;
  }
  const read = name => JSON.parse(readFileSync(new URL(`../data/${name}.json`, import.meta.url), "utf8"));
  const { DISPATCH_PROFILE, DISPATCH_SLOT, GITHUB_REPOSITORY, LAUNCH_READ_TOKEN, GITHUB_OUTPUT } = process.env;
  const api = { repository: GITHUB_REPOSITORY, token: LAUNCH_READ_TOKEN, runId: process.env.GITHUB_RUN_ID };
  const recover = process.env.RECOVER_SLOT === "true";
  if (recover && read("current-patch").launchTransition) throw new Error("开服档沿用专用补采机制");
  const { slot, notice } = await planRegularSlot({ dispatchSlot: DISPATCH_SLOT, dispatchProfile: DISPATCH_PROFILE, recover }, api);
  if (notice) {
    console.log(`::notice::${notice}`);
    return;
  }
  const selection = selectDataRefreshPlan({ dispatchProfile: DISPATCH_PROFILE, regularSlot: Boolean(slot),
    current: read("current-patch"), family: read("guide-family-stats") });
  if (selection.reason) console.log(selection.reason);
  const plan = await resolveLaunchPlan(selection, api);
  if (!plan.profile) return;
  if (plan.launchKey) console.log(`采集未完成的开服档 ${plan.launchKey}，实际采样时间见本次回执`);
  appendFileSync(GITHUB_OUTPUT, `profile=${plan.profile}\n` +
    (slot ? `slot_marker=${regularMarker(slot.key)}\n` : "") +
    (plan.launchKey ? `launch_marker=${completionName(plan.launchKey)}\n` : ""), "utf8");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
