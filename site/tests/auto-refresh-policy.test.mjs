import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { changedDataFiles, preflightReason, verifyAlignment, verifyCollectedModules, verifyFamilyContinuity } from "../scripts/check-auto-refresh.mjs";
import { automaticRefreshModules } from "../scripts/run-data-refresh.mjs";
import { refreshCohort, verifyLookup } from "../scripts/refresh-cohort.mjs";
import { checkUpstream, formatDotSummary, refreshSummaryMarkdown, summarizeRefresh } from "../scripts/check-refresh-alerts.mjs";
import { launchClockStarts, pendingLaunchWindow, planRegularSlot, readLaunchClock, regularRefreshSlot, regularSlotClaimed,
  selectDataRefreshPlan } from "../scripts/select-data-refresh-plan.mjs";
import { awaitsFullLaunchPlacement, publishedBoardCatalog, publishedBoardQueries, publishedBoardQueryConflict, requireCleanCheckout, writeReviewCandidate } from "../scripts/run-conditional-refresh.mjs";

const current = {
  seasonId: "s19-pbe",
  build: "6035832",
  metaTftPatch: { patch: "19.1", bPatch: "c" },
  effectiveAt: "2026-11-25T20:56:38Z",
};
const family = { set: "TFTSet19", queue: "PBE", model: 429, updatedAt: "2026-11-26T08:28:58Z" };
const upstream = {
  build: 6035832, patch: "19.1c", lookupPatch: "19.1", model: 429,
  sampledAt: Date.parse("2026-11-26T09:30:00Z"), warnings: [],
};

test("the family review uses the family clock even when trends finish later", () => {
  const snapshot = { ...family, set: "TFTSet19", queue: "RANKED", patch: "19.1c", updatedAt: "2026-11-26T12:00:00.000Z" };
  const trends = { batches: [{ capturedAt: "2026-11-26T12:00:00.006Z" }] };
  const report = updatedAt => summarizeRefresh({ current: { ...current, effectiveAt: "2026-11-25T00:00:00Z" },
    family: snapshot, trends, review: { ...snapshot, updatedAt } });
  assert.deepEqual(report(snapshot.updatedAt).warnings, []);
  assert.equal(report(snapshot.updatedAt).latestSample, trends.batches[0].capturedAt);
  assert.match(report("2026-11-26T11:59:59.999Z").warnings.join(" "), /复核清单较旧/);
});

test("the scheduled fast profile refreshes the two snapshots allowed by the publisher", () => {
  const site = new URL("../", import.meta.url);
  const plan = execFileSync(process.execPath, ["scripts/run-data-refresh.mjs", "--profile", "fast", "--dry-run"],
    { cwd: fileURLToPath(site), encoding: "utf8" });
  assert.match(plan, /1\. guide-family-stats \+ comp-trends .*\r?\n2\. data:verify /);
  assert.doesNotMatch(plan, /hero-stats|guide-placement/);
});

test("a fast refresh adds placement only when the published board query plan matches its build", async () => {
  const plan = { seasonId: current.seasonId, build: current.build, boards: [
    { sectionId: "guide", teamId: "edited-board", signature: "original" },
  ], review: [] };
  const fetcher = async url => {
    assert.equal(String(url), "https://tftnotes.com/api/guides/board-query?rum_ignore=1");
    return Response.json(plan);
  };
  assert.deepEqual(await publishedBoardQueries(current, fetcher), plan);
  await assert.rejects(publishedBoardQueries({ ...current, build: "123" }, fetcher), /构建与本轮不同/);
  await assert.rejects(publishedBoardQueries(current, async () => new Response(null, { status: 404 })), /端点不可用/);
  const path = "site/data/guide-placement.json";
  assert.throws(() => changedDataFiles(` M ${path}\0`, "fast"), /未授权/);
  assert.deepEqual(changedDataFiles(` M ${path}\0`, "fast", { boardQueries: true }), [path]);
  assert.throws(() => verifyCollectedModules("fast", { profile: "fast", boardQueries: true,
    modules: ["guide-family-stats", "comp-trends"] }, {}), /guide-placement/);
});

test("only the pending S19 launch placement needs a full refresh before targeted queries", () => {
  const launch = { ...current, seasonId: "s19-live", launchTransition: true };
  assert(awaitsFullLaunchPlacement(launch, { sampleStatus: "pending" }));
  assert(!awaitsFullLaunchPlacement(launch, { records: [{}] }));
  assert(!awaitsFullLaunchPlacement({ ...launch, launchTransition: false }, { sampleStatus: "pending" }));
  assert(!awaitsFullLaunchPlacement(current, { sampleStatus: "pending" }));
});

test("the final board plan read retries a disconnect and keeps stale or unverifiable samples out of the candidate", async () => {
  const board = { sectionId: "guide", teamId: "edited-board", signature: "original" };
  const plan = { seasonId: current.seasonId, build: current.build, boards: [board], review: [] };
  const signals = [];
  const reconnect = async (_url, { signal }) => {
    signals.push(signal);
    if (signals.length === 1) throw new TypeError("fetch failed");
    return Response.json(plan);
  };
  assert.equal(await publishedBoardQueryConflict(current, plan, reconnect), null);
  assert.equal(signals.length, 2);
  assert.notEqual(signals[0], signals[1]);

  const unavailable = await publishedBoardQueryConflict(current, plan, async () => {
    throw new TypeError("fetch failed");
  });
  assert.match(unavailable, /无法复核/);
  const updated = await publishedBoardQueryConflict(current, plan,
    async () => Response.json({ ...plan, boards: [{ ...board, signature: "new" }] }));
  assert.match(updated, /签名已变化/);
  const cleared = await publishedBoardQueryConflict(current, plan, async () => Response.json({ ...plan, boards: [] }));
  assert.match(cleared, /退出线上重查计划/);

  const empty = { ...plan, boards: [] };
  assert.match(await publishedBoardQueryConflict(current, empty, async () => Response.json(plan)), /新增线上棋盘重查项/);
  const reviewOnly = { ...empty, review: [{ ...board, signature: "condition-a" }] };
  assert.deepEqual(await publishedBoardQueries(current, async () => Response.json(reviewOnly)), reviewOnly);
  assert.match(await publishedBoardQueryConflict(current, empty, async () => Response.json(reviewOnly)), /新增线上棋盘复核项/);
  const reviewChanged = { ...reviewOnly, review: [{ ...board, signature: "condition-b" }] };
  assert.match(await publishedBoardQueryConflict(current, reviewOnly, async () => Response.json(reviewChanged)), /签名已变化/);
  const sampledOnly = { ...empty, sampled: [board] };
  assert.match(await publishedBoardQueryConflict(current, empty, async () => Response.json(sampledOnly)), /新增线上棋盘已采样项/);
});

test("the live catalog keeps published edits available after the targeted queue clears", async () => {
  const edition = "s19-pbe-19.1.0.5973071";
  const catalog = { seasonId: edition, build: current.build, boards: [{ edition, teamId: "edited-board" }] };
  const fetcher = async url => {
    if (url.pathname === "/api/guides/board-query") return Response.json({ ...current, boards: [], review: [] });
    assert.equal(String(url), "https://tftnotes.com/api/guides/catalog?rum_ignore=1");
    return Response.json(catalog);
  };
  assert.deepEqual((await publishedBoardQueries(current, fetcher)).boards, []);
  assert.deepEqual(await publishedBoardCatalog(edition, current.build, fetcher), catalog);
  assert.equal(await publishedBoardCatalog(edition, "123", fetcher), null);
});

test("the live catalog retries one timeout before checking the current build", async () => {
  const edition = "s19-pbe-19.1.0.5973071";
  const catalog = { seasonId: edition, build: current.build, boards: [{ edition }] };
  const signals = [];
  const recovered = await publishedBoardCatalog(edition, current.build, async (url, { signal }) => {
    assert.equal(url.pathname, "/api/guides/catalog");
    signals.push(signal);
    if (signals.length === 1) throw new DOMException("request timed out", "TimeoutError");
    return Response.json(catalog);
  });
  assert.deepEqual(recovered, catalog);
  assert.equal(signals.length, 2);
  assert.notEqual(signals[0], signals[1]);

  let attempts = 0;
  const unavailable = await publishedBoardCatalog(edition, current.build, async () => {
    attempts++;
    throw new DOMException("request timed out", "TimeoutError");
  });
  assert.equal(unavailable, null);
  assert.equal(attempts, 2);

  attempts = 0;
  const wrongBuild = await publishedBoardCatalog(edition, current.build, async () => {
    attempts++;
    return Response.json({ ...catalog, build: "123" });
  });
  assert.equal(wrongBuild, null);
  assert.equal(attempts, 1);
});

test("dispatch is the only refresh trigger and publication requires a verified candidate", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/data-refresh.yml", import.meta.url), "utf8");
  assert.match(workflow, /workflow_dispatch:/);
  assert.doesNotMatch(workflow, /^\s+schedule:|github\.event\.schedule/m);
  assert.match(workflow, /inputs\.profile == 'launch' && inputs\.slot != 'auto'/);
  assert.match(workflow, /inputs\.profile != 'launch' \|\| inputs\.slot == 'auto' \|\| needs\.check-launch\.outputs\.profile != ''/);
  for (const dispatchProfile of ["fast", "daily", "all"]) {
    assert.deepEqual(selectDataRefreshPlan({ dispatchProfile, current }), { profile: dispatchProfile });
  }
  assert.match(workflow, /node scripts\/select-data-refresh-plan\.mjs/);
  assert.match(workflow, /run-conditional-refresh\.mjs --profile "\$PROFILE" --dry-run/);
  assert.match(workflow, /run-conditional-refresh\.mjs --profile "\$PROFILE" --output "\$REVIEW_OUTPUT"/);
  assert.match(workflow, /steps\.refresh\.outputs\.candidate == 'true'\s+uses: actions\/upload-artifact@v4/);
  assert.match(workflow, /steps\.plan\.outputs\.launch_marker != '' && steps\.review\.outcome == 'success'/);
  const credentials = workflow.indexOf("      - name: 核对自动发布凭据");
  assert.ok(credentials > workflow.indexOf("      - name: Upload data candidate"));
  assert.doesNotMatch(workflow.slice(0, credentials), /DATA_REFRESH_TOKEN|DATA_REFRESH_APP_PRIVATE_KEY|git push|gh pr |publish-auto-refresh/);
  assert.match(workflow.slice(credentials), /核对自动发布凭据\s+if: steps\.review\.outcome == 'success'/);
  assert.match(workflow, /if: steps\.review\.outcome == 'success' && vars\.DATA_REFRESH_APP_ID != ''\s+uses: actions\/create-github-app-token@v2/);
  assert.match(workflow, /Publish verified data through protected main\s+if: steps\.review\.outcome == 'success'/);
  assert.match(workflow, /scripts\/publish-auto-refresh\.mjs --profile "\$PROFILE" --candidate "\$REVIEW_OUTPUT"/);
});

test("北京时间仅早八完整日更、晚八快更，手动追加不占档", async () => {
  for (const [hour, profile] of [[0, "daily"], [12, "fast"]]) {
    const now = Date.UTC(2026, 11, 2, hour);
    const key = new Date(now).toISOString().slice(0, 16) + "Z";
    assert.equal(regularRefreshSlot({ dispatchSlot: "auto", dispatchProfile: profile, now }).key, key);
    assert.deepEqual(await planRegularSlot({ dispatchSlot: "", dispatchProfile: profile, now }), {});
  }
  for (const [time, profile] of [["01:17", "fast"], ["02:53", "daily"], ["07:17", "fast"],
    ["13:17", "fast"], ["19:17", "fast"]]) {
    const key = `2026-12-02T${time}Z`;
    const request = { dispatchProfile: profile, now: Date.parse(key) };
    assert.equal(regularRefreshSlot({ ...request, dispatchSlot: "auto" }), undefined);
    assert.throws(() => regularRefreshSlot({ ...request, dispatchSlot: key }), /档位与采集配置不匹配/);
  }
});

test("auto and exact dispatches identify the same UTC slot", () => {
  const slot = "2026-12-02T12:00Z";
  const now = Date.parse("2026-12-02T12:01:00Z");
  const auto = regularRefreshSlot({ dispatchSlot: "auto", dispatchProfile: "fast", now });
  assert.equal(auto.expired, false);
  assert.equal(auto.key, slot);
  assert.deepEqual(regularRefreshSlot({ dispatchSlot: slot, dispatchProfile: "fast", now }), auto);
  assert.equal(regularRefreshSlot({ dispatchSlot: slot, dispatchProfile: "fast", now: now + 86400000 }).expired, true);
  assert.throws(() => regularRefreshSlot({ dispatchSlot: slot, dispatchProfile: "daily", now }));
  assert.throws(() => regularRefreshSlot({ dispatchSlot: "2026-12-02T05:17Z", dispatchProfile: "fast", now }));
  assert.equal(regularRefreshSlot({ dispatchProfile: "fast", now }), undefined);
});

test("only a claimed UTC slot suppresses the duplicate clock; a preview or a different slot does not", async () => {
  const slot = regularRefreshSlot({ dispatchSlot: "auto", dispatchProfile: "fast", now: Date.parse("2026-12-02T12:00:04Z") });
  const check = (name, conclusion) => regularSlotClaimed(slot, {
    repository: "example/site", token: "test",
    fetcher: async url => Response.json(url.includes("/workflows/")
      ? { workflow_runs: [{ id: 42 }] }
      : { jobs: [{ steps: [{ name, conclusion, completed_at: "2026-12-02T12:01:00Z" }] }] }),
  });
  assert.equal(await check("Regular refresh slot 2026-12-02T12:00Z", "success"), true);
  assert.equal(await check("Regular refresh slot 2026-12-02T12:00Z", "skipped"), false);
  assert.equal(await check("Regular refresh slot 2026-12-01T12:00Z", "success"), false);
});

function regularRun(steps) {
  return {
    repository: "example/site", token: "test",
    fetcher: async url => Response.json(url.includes("/workflows/")
      ? { workflow_runs: [{ id: 42 }] }
      : { jobs: [{ conclusion: steps.some(step => step.conclusion === "failure") ? "failure" : "success", steps }] }),
  };
}

const claimedFastSlot = { name: "Regular refresh slot 2026-12-02T12:00Z", conclusion: "success",
  completed_at: "2026-12-02T12:01:00Z" };

test("自动派发按配置选择当日开放档位，与明确派发共用领取记录", async () => {
  const request = { dispatchSlot: "auto", dispatchProfile: "fast",
    now: Date.parse("2026-12-02T12:02:00Z") };
  const explicit = regularRefreshSlot({ ...request, dispatchSlot: "2026-12-02T12:00Z" });
  assert.deepEqual(await planRegularSlot(request, regularRun([])), { slot: explicit });
  assert.match((await planRegularSlot(request, regularRun([claimedFastSlot]))).notice, /已派采，同一档仅执行一次/);
  assert.equal(regularRefreshSlot({ ...request, now: Date.parse("2026-12-02T12:44:59Z") }).key, "2026-12-02T12:00Z");
  assert.equal(regularRefreshSlot({ ...request, dispatchProfile: "daily",
    now: Date.parse("2026-12-02T00:00:00Z") }).key, "2026-12-02T00:00Z");
});

test("自动派发在档位外正常跳过，窗口满 45 分钟关闭", async () => {
  for (const [dispatchProfile, at] of [
    ["fast", "2026-12-02T11:59:59Z"], ["fast", "2026-12-02T12:45:00Z"],
    ["fast", "2026-12-02T00:00:00Z"], ["daily", "2026-12-02T12:01:00Z"],
    ["daily", "2026-12-01T23:59:59Z"], ["daily", "2026-12-02T00:45:00Z"],
  ]) {
    const result = await planRegularSlot({ dispatchSlot: "auto",
      dispatchProfile, now: Date.parse(at) });
    assert.equal(result.slot, undefined);
    assert.match(result.notice, /跳过本次派发/);
  }
});

test("过期的明确档位只检查原档领取记录", async () => {
  const request = { dispatchSlot: "2026-12-02T12:00Z", dispatchProfile: "fast", now: Date.parse("2026-12-02T17:30:00Z") };
  assert.match((await planRegularSlot(request, regularRun([claimedFastSlot]))).notice, /已派采/);
  await assert.rejects(planRegularSlot(request, regularRun([])), /已错过 2026-12-02T12:00Z/);
});

test("refresh refuses linked dependencies even when git reports a clean checkout", t => {
  const cwd = mkdtempSync(join(tmpdir(), "tft-refresh-install-"));
  const modules = join(cwd, "site", "node_modules");
  t.after(() => {
    // Removing the target first leaves a dangling junction on Windows.
    if (lstatSync(modules, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(modules);
    rmSync(cwd, { recursive: true, force: true });
  });
  execFileSync("git", ["init", "--quiet"], { cwd });
  writeFileSync(join(cwd, ".git", "info", "exclude"), "/site/node_modules\n");
  mkdirSync(join(cwd, "site"));
  requireCleanCheckout(cwd);
  const shared = join(cwd, "shared");
  mkdirSync(shared);
  symlinkSync(shared, modules, process.platform === "win32" ? "junction" : "dir");
  assert.throws(() => requireCleanCheckout(cwd), /node_modules 是目录链接/);
});

test("a review artifact applies to its recorded base and contains only verified paths", t => {
  const scratch = mkdtempSync(join(tmpdir(), "tft-data-review-"));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const repo = join(scratch, "repo");
  const data = join(repo, "site", "data");
  const preview = join(scratch, "preview");
  const output = join(scratch, "artifact");
  const receipt = join(scratch, "input.json");
  const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });
  mkdirSync(data, { recursive: true });
  writeFileSync(join(data, "snap.json"), '{"status":"old"}\n');
  writeFileSync(join(data, "unrelated.json"), "{}\n");
  git(repo, "init", "--quiet");
  git(repo, "add", "site/data");
  git(repo, "-c", "user.name=Review test", "-c", "user.email=review@example.invalid", "commit", "--quiet", "-m", "base");
  const base = git(repo, "rev-parse", "HEAD").trim();
  git(repo, "worktree", "add", "--detach", "--quiet", preview, base);

  const newText = '{"status":"fresh"}\n';
  const binary = Buffer.from([0, 1, 128, 255]);
  const receiptBody = '{"profile":"daily","modules":[]}\n';
  writeFileSync(join(data, "snap.json"), newText);
  writeFileSync(join(data, "new.json"), binary);
  writeFileSync(join(data, "unrelated.json"), '{"notApproved":true}\n');
  writeFileSync(receipt, receiptBody);
  const changes = [
    { path: "site/data/snap.json", change: "M" },
    { path: "site/data/new.json", change: "A" },
  ];
  writeReviewCandidate({ profile: "daily", receipt, output, changes, cwd: repo });
  const candidate = JSON.parse(readFileSync(join(output, "candidate.json"), "utf8"));
  assert.equal(candidate.base, base);
  assert.equal(candidate.profile, "daily");
  assert.deepEqual(candidate.changes, changes);
  assert.equal(readFileSync(join(output, "receipt.json"), "utf8"), receiptBody);
  const patch = join(output, "candidate.patch");
  assert.match(readFileSync(patch, "utf8"), /GIT binary patch/);
  git(preview, "apply", "--check", "--index", patch);
  git(preview, "apply", "--index", patch);
  assert.equal(readFileSync(join(preview, "site", "data", "snap.json"), "utf8").replace(/\r\n/g, "\n"), newText);
  assert.deepEqual(readFileSync(join(preview, "site", "data", "new.json")), binary);
  assert.equal(readFileSync(join(preview, "site", "data", "unrelated.json"), "utf8").trim(), "{}");
});

test("opening dispatch retries each due window until verified collection completes", async () => {
  const live = { ...current, seasonId: "s19-live", launchTransition: true,
    metaTftPatch: { patch: "19.1" }, effectiveAt: "2026-12-02T17:30:00Z" };
  const native = { ...family, queue: "RANKED" };
  const planAt = (hours, batch = native, dispatchProfile = "launch") => selectDataRefreshPlan({ dispatchProfile,
    regularSlot: dispatchProfile !== "launch",
    current: live, family: batch, now: Date.parse(live.effectiveAt) + hours * 3600000 });
  assert.deepEqual(await planRegularSlot({ dispatchProfile: "launch", dispatchSlot: "auto" }), {});
  assert.deepEqual(planAt(3.99), {});
  assert.match(planAt(4, { ...native, sampleStatus: "pending" }).reason, /等待人工验收/);
  assert.equal(planAt(4).launchWindows[0].profile, "fast");
  assert.match(planAt(7.99).launchWindows[0].launchKey, /\/\+4h$/);
  assert.equal(planAt(8, native, "daily").launchWindows[0].profile, "fast");
  assert.match(planAt(8).launchWindows[0].launchKey, /\/\+8h$/);
  assert.equal(planAt(12).launchWindows[0].profile, "daily");
  assert.deepEqual(planAt(16).fallback, {});
  assert.deepEqual(planAt(16, native, "fast").fallback, { profile: "fast" });

  const [daily, eight, four] = planAt(17).launchWindows;
  const check = async steps => await pendingLaunchWindow([daily, eight, four], {
    repository: "example/site", token: "test", fetcher: async url => Response.json(url.includes("/workflows/")
      ? { workflow_runs: [{ id: 42 }] }
      : { jobs: [{ steps }] }),
  });
  const marker = (plan, conclusion = "success", completed_at = "2026-12-03T11:00:00Z") =>
    ({ name: `Verified launch data ${plan.launchKey}`, conclusion, completed_at });
  assert.equal(await check([marker(daily, "skipped")]), daily);
  assert.equal(await check([marker(daily, "success", "2026-12-03T01:00:00Z")]), daily);
  assert.equal(await check([marker(daily)]), eight);
  assert.equal(await check([marker(daily), marker(eight)]), four);
  assert.equal(await check([marker(daily), marker(eight), marker(four)]), undefined);
});

test("the Windows clock arms only the released ranked transition and schedules a late installation as a catch-up", () => {
  const postLaunch = { ...current, launchTransition: true, seasonId: "s19-live",
    metaTftPatch: { patch: "19.2" }, effectiveAt: "2026-12-02T04:15:01.100Z" };
  const effective = Date.parse(postLaunch.effectiveAt);
  assert.deepEqual(launchClockStarts({ ...current, launchTransition: true }, effective), []);
  assert.deepEqual(launchClockStarts({ ...postLaunch, launchTransition: false }, effective), []);
  assert.deepEqual(launchClockStarts({ ...postLaunch, metaTftPatch: { patch: "19.2", bPatch: "b" } }, effective), []);
  const starts = launchClockStarts(postLaunch, effective);
  assert.deepEqual(starts.map(start => (start - effective) / 3_600_000), [4, 4.5, 5, 8, 8.5, 9, 12, 12.5, 13]);
  const late = effective + 11 * 3_600_000;
  assert.deepEqual(launchClockStarts(postLaunch, late), [late + 60_000, ...starts.slice(-3)]);
});

test("Windows launch dispatch shares the native gate and sees the same verified completion markers", async () => {
  const live = { ...current, launchTransition: true, seasonId: "s19-live",
    metaTftPatch: { patch: "19.2" }, effectiveAt: "2026-12-02T08:00:00Z" };
  const native = { ...family, queue: "1100" };
  const now = Date.parse("2026-12-02T20:00:00Z");
  const plan = selectDataRefreshPlan({ dispatchProfile: "launch", current: live, family: native, now });
  assert.deepEqual(selectDataRefreshPlan({ dispatchProfile: "daily", current: live, family: native, now }), { profile: "daily" });
  const api = { repository: "example/site", token: "test", now };
  const checked = [];
  const planned = async (patch, batch, steps = []) => readLaunchClock({ ...api, fetcher: async url => {
    checked.push(new URL(url).pathname);
    if (url.includes("current-patch.json")) return Response.json(patch);
    if (url.includes("guide-family-stats.json")) return Response.json(batch);
    if (url.includes("/workflows/")) return Response.json({ workflow_runs: [{ id: 42 }] });
    return Response.json({ jobs: [{ steps }] });
  } });
  assert.equal(await planned(current, family), null);
  assert.equal(checked.length, 1);
  checked.length = 0;
  assert.equal(await planned(live, { ...native, model: null }), null);
  assert.equal(checked.length, 2);
  assert.equal(await planned(live, { ...native, queue: "PBE" }), null);
  const [daily, eight, four] = plan.launchWindows;
  const marker = window => ({ name: `Verified launch data ${window.launchKey}`, conclusion: "success",
    completed_at: new Date(window.windowStart).toISOString() });
  assert.deepEqual(await planned(live, native, [marker(eight), marker(four)]), { key: daily.launchKey, profile: "daily" });
  assert.equal(await planned(live, native, [marker(daily), marker(eight), marker(four)]), null);
});

test("S19 ranked preflight verifies season, patch, model and freshness without querying the PBE build", async () => {
  const live = { ...current, seasonId: "s19-live", queue: "RANKED", build: undefined,
    tierFilter: ["Master", "Diamond"], metaTftPatch: { patch: "19.1" } };
  const ranked = { ...family, queue: "RANKED" };
  const source = { tft_set: "TFTSet19", queue_id: 1100, cluster_id: family.model };
  const fetcher = async raw => {
    const url = new URL(raw);
    assert.equal(url.hostname, "api-hc.metatft.com");
    assert.equal(url.searchParams.get("queue"), "1100");
    assert.equal(url.searchParams.get("patch"), "current");
    if (url.pathname.endsWith("/comps_data")) return Response.json(source);
    assert.ok(url.pathname.endsWith("/comps_stats"));
    assert.equal(url.searchParams.get("rank"), "DIAMOND,MASTER");
    return Response.json({ ...source, resolved_patch: { patch: "19.1", b_patch_version: "" }, updated: upstream.sampledAt });
  };
  const probe = await checkUpstream(live, ranked, fetcher);
  assert.deepEqual(probe, { warnings: [], patch: "19.1", model: family.model,
    sampledAt: new Date(upstream.sampledAt).toISOString() });
  const check = overrides => preflightReason(live, ranked, { upstream: { ...probe, ...overrides } });
  assert.equal(check({}), null);
  assert.match(check({ patch: "19.1a" }), /正式服补丁待复核/);
  assert.match(check({ model: 430 }), /体系模型待复核/);
  assert.match(check({ sampledAt: "2026-11-26T07:00:00Z" }), /早于/);
  assert.match(check({ sampledAt: undefined }), /完整/);
  assert.match(preflightReason(live, family, { upstream: probe }), /队列/);
  const launch = { ...live, launchTransition: true };
  const pending = { ...ranked, sampleStatus: "pending", model: null, updatedAt: null };
  assert.match(preflightReason(launch, pending, { upstream: probe }), /人工验收首批正式服/);
  assert.match(preflightReason(launch, { ...pending, queue: "PBE" }, { upstream: probe }), /队列/);
  assert.equal(preflightReason(launch, ranked, { upstream: probe }), null);
  const wrongSource = await checkUpstream(live, ranked, async () => Response.json({ ...source, tft_set: "TFTSet18" }));
  assert.match(preflightReason(live, ranked, { upstream: wrongSource }), /完整/);
});

test("scheduled ranked refresh accepts the published rank and separate trend window", async () => {
  const current = { seasonId: "s19-live", queue: "1100", tierFilter: ["PLATINUM", "EMERALD"],
    patchWindowDays: 30, trendWindowDays: 1, build: "6072346",
    metaTftPatch: { patch: "19.1", bPatch: "b" }, effectiveAt: "2026-12-03T04:00:00Z" };
  const statsUrl = "https://api-hc.metatft.com/tft-comps-api/comps_stats?rank=EMERALD,PLATINUM&days=30";
  const family = { set: "TFTSet19", queue: "1100", model: 430, patch: "19.1b", days: 30,
    statsUrl, updatedAt: "2026-12-08T04:00:00Z" };
  const body = { tft_set: family.set, queue_id: 1100, cluster_id: family.model,
    updated: Date.parse("2026-12-08T06:00:00Z"), resolved_patch: { patch: "19.1", b_patch_version: "b" } };
  const calls = [];
  const upstream = await checkUpstream(current, family, async raw => {
    const url = new URL(raw);
    calls.push(url.pathname);
    assert.equal(url.searchParams.get("patch"), "current");
    if (url.pathname.endsWith("/comps_stats")) {
      assert.equal(url.searchParams.get("rank"), "EMERALD,PLATINUM");
      assert.equal(url.searchParams.get("days"), "30");
    }
    return Response.json(body);
  });
  assert.equal(calls.length, 2);
  assert.equal(preflightReason(current, family, { upstream }), null);
  assert.match(preflightReason(current, { ...family, days: 3 }, { upstream }), /人工对齐/);
  assert.match(preflightReason(current, { ...family, statsUrl: statsUrl.replace("EMERALD,PLATINUM", "EMERALD") }, { upstream }), /人工对齐/);
  const cohort = refreshCohort(current);
  const candidate = { ...family, updatedAt: "2026-12-08T06:00:00Z" };
  const batch = { model: 430, patch: "19.1b", windowDays: 1, rank: cohort.rank, statsUrl: statsUrl.replace("days=30", "days=1"),
    capturedAt: "2026-12-08T05:59:30Z", familyUpdatedAt: candidate.updatedAt };
  const context = { cohort, familyChanged: true, trend: { batches: [batch] } };
  assert.doesNotThrow(() => verifyFamilyContinuity(family, candidate, context));
  assert.throws(() => verifyFamilyContinuity(family, { ...candidate, days: 3 }, context), /段位和窗口/);
  assert.throws(() => verifyFamilyContinuity(family, candidate, { ...context,
    trend: { batches: [{ ...batch, windowDays: 30 }] } }), /趋势窗口/);
  const archiveId = "ranked-s19-19.1b-platinum-emerald-d30";
  const archive = `site/public/stats-history/${archiveId}/heroes.json`;
  assert.deepEqual(changedDataFiles(`?? ${archive}\0`, "daily", { archiveId }), [archive]);
  const report = summarizeRefresh({ current, family, trends: {}, upstream, tierLines: { fallback: true } });
  assert.ok(report.alerts.some(alert => alert.includes("少于 8 套")));
});

test("scheduled refresh can proceed only with the confirmed patch, build, model and fresh sample", () => {
  const check = overrides => preflightReason(current, family, { upstream: { ...upstream, ...overrides } });
  assert.equal(check({}), null);
  assert.match(check({ build: 6037882 }), /构建待复核/);
  assert.match(check({ patch: "19.1d" }), /补丁或构建待复核/);
  assert.match(check({ model: 430 }), /体系模型待复核/);
  assert.match(check({ sampledAt: "2026-11-26T07:00:00Z" }), /早于/);
  assert.match(check({ patch: undefined }), /完整/);
  assert.match(check({ warnings: ["upstream unavailable"] }), /完整/);
  assert.match(preflightReason(current, { ...family, queue: "Ranked" }, { upstream }), /队列/);
});

test("the second preflight compares against the committed batch after collection", () => {
  const repo = mkdtempSync(join(tmpdir(), "tft-preflight-"));
  try {
    const site = join(repo, "site");
    const script = join(site, "scripts", "check-auto-refresh.mjs");
    const batch = join(site, "data", "guide-family-stats.json");
    const report = join(repo, "upstream.json");
    const git = (...args) => execFileSync("git", args, { cwd: repo, encoding: "utf8" });
    const preflight = () => execFileSync(process.execPath, [script, "preflight", "--report", report], { encoding: "utf8" });
    mkdirSync(join(site, "scripts"), { recursive: true });
    mkdirSync(join(site, "data"));
    mkdirSync(join(site, "domain"));
    copyFileSync(new URL("../domain/rank-scope.mjs", import.meta.url), join(site, "domain", "rank-scope.mjs"));
    copyFileSync(new URL("../scripts/check-auto-refresh.mjs", import.meta.url), script);
    copyFileSync(new URL("../scripts/position-stats.mjs", import.meta.url), join(site, "scripts", "position-stats.mjs"));
    copyFileSync(new URL("../scripts/run-data-refresh.mjs", import.meta.url), join(site, "scripts", "run-data-refresh.mjs"));
    copyFileSync(new URL("../scripts/refresh-cohort.mjs", import.meta.url), join(site, "scripts", "refresh-cohort.mjs"));
    writeFileSync(join(site, "data", "current-patch.json"), JSON.stringify(current));
    writeFileSync(batch, JSON.stringify(family));
    git("init", "--quiet");
    git("add", "site/data");
    git("-c", "user.name=Data Refresh Test", "-c", "user.email=refresh@example.invalid", "commit", "--quiet", "-m", "published");
    writeFileSync(batch, JSON.stringify({ ...family, updatedAt: "2026-11-26T09:30:01Z" }));
    writeFileSync(report, JSON.stringify({ upstream }));
    assert.match(preflight(), /上游版本、构建、模型和样本时间已对齐/);

    writeFileSync(report, JSON.stringify({ upstream: { ...upstream, sampledAt: "2026-11-26T07:00:00Z" } }));
    assert.throws(preflight, error => error.status === 2 && /早于/.test(error.stdout));
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("the refresh path policy only accepts tracked edits to the selected stats", () => {
  assert.deepEqual(changedDataFiles(" M site/data/guide-family-stats.json\0", "fast"),
    ["site/data/guide-family-stats.json"]);
  assert.deepEqual(changedDataFiles("", "fast"), []);
  assert.throws(() => changedDataFiles(" M site/data/hero-stats.json\0", "fast"), /未授权/);
  assert.deepEqual(changedDataFiles(" M site/data/emblem-stats.json\0", "daily"), ["site/data/emblem-stats.json"]);
  assert.deepEqual(changedDataFiles(" M site/data/emblem-stats.json\0", "all"), ["site/data/emblem-stats.json"]);
  for (const change of [" M site/data/current-patch.json", " M site/data/patch-recommendations.json", " M site/data/public-preview.json",
    " M .github/workflows/checks.yml", " D site/data/guide-family-stats.json", "?? site/data/comp-trends.json",
    "M  site/data/guide-family-stats.json", " T site/data/comp-trends.json"]) {
    assert.throws(() => changedDataFiles(change + "\0", "fast"), /未授权或非修改/);
  }
});

test("the ranked scope refuses either PBE marker on an otherwise matching lookup", () => {
  const ranked = refreshCohort({ ...current, seasonId: "s19-live" });
  const metadata = { set: "TFTSet19", patch: "19.1", release: "rls-19.1.0.6045507.Set19.Shipping" };
  assert.doesNotThrow(() => verifyLookup({ _metadata: metadata }, ranked));
  for (const changes of [{ patch: "pbe" }, { release: metadata.release + ".pbe" }]) {
    assert.throws(() => verifyLookup({ _metadata: { ...metadata, ...changes } }, ranked), /lookup does not match/);
  }
});

test("archive paths require a receipt for the exact batch and accept only allowed change types", () => {
  const archiveId = "pbe-s19-2026-11-27-19.1c";
  const dir = `site/public/stats-history/${archiveId}`;
  const valid = [" M site/data/stats-history.json", `?? ${dir}/heroes.json`, ` M ${dir}/equipment.json`];
  const status = entries => entries.map(entry => entry + "\0").join("");
  assert.deepEqual(changedDataFiles(status(valid), "daily", { archiveId }), valid.map(entry => entry.slice(3)));
  const newBuildId = archiveId + "-6045507";
  const newFile = `site/public/stats-history/${newBuildId}/heroes.json`;
  assert.deepEqual(changedDataFiles(status(["?? " + newFile]), "daily", { archiveId: newBuildId }), [newFile]);
  assert.throws(() => changedDataFiles(status([` M ${dir}/heroes.json`]), "daily", { archiveId: newBuildId }), /未授权/);
  for (const entry of valid) assert.throws(() => changedDataFiles(status([entry]), "daily"), /未授权/);
  for (const entry of [
    "?? site/data/stats-history.json", "?? site/data/hero-stats.json", " M site/data/current-patch.json",
    `?? ${dir}/other.json`, `?? ${dir}/nested/heroes.json`, ` D ${dir}/heroes.json`, ` T ${dir}/heroes.json`,
    `A  ${dir}/heroes.json`, `?? ${dir}/../heroes.json`, "?? site/public/stats-history/ranked-s19-19.1/heroes.json",
  ]) assert.throws(() => changedDataFiles(status([entry]), "daily", { archiveId }), /未授权/);
  assert.throws(() => changedDataFiles("", "daily", { archiveId: "../other" }), /无效归档批次/);
});

test("the release guard verifies newly archived content and rejects edits to other history entries", t => {
  const repo = mkdtempSync(join(fileURLToPath(new URL("../", import.meta.url)), ".archive-policy-test-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const site = join(repo, "site");
  const oldArchiveId = "pbe-s19-2026-11-27-19.1c";
  const archiveId = oldArchiveId + "-" + current.build;
  const directory = join(site, "public", "stats-history", archiveId);
  const guard = join(site, "scripts", "check-auto-refresh.mjs");
  const receipt = join(repo, ".git", "test-receipt.json");
  mkdirSync(join(site, "scripts"), { recursive: true });
  mkdirSync(join(site, "data"));
  mkdirSync(join(site, "domain"));
  copyFileSync(new URL("../domain/rank-scope.mjs", import.meta.url), join(site, "domain", "rank-scope.mjs"));
  const writeData = (id, value) => writeFileSync(join(site, "data", id + ".json"), JSON.stringify(value));
  for (const name of ["check-auto-refresh.mjs", "refresh-cohort.mjs", "position-stats.mjs"]) {
    copyFileSync(new URL("../scripts/" + name, import.meta.url), join(site, "scripts", name));
  }
  const modules = automaticRefreshModules("fast", { archive: true });
  const summary = { ok: true, currentPatch: { patch: "19.1c", build: current.build },
    modules: modules.map(id => ({ id, file: `data/${id}.json`, patch: "19.1c", build: current.build, alignment: "aligned" })) };
  writeFileSync(join(site, "scripts", "run-data-refresh.mjs"),
    `export const automaticRefreshModules = () => ${JSON.stringify(modules)};
if (process.argv.includes("--status")) console.log(${JSON.stringify(JSON.stringify(summary))});\n`);
  const heroes = { date: "2026-11-27", rows: { hero: { games: 100 } } };
  const equipment = { standard: { items: { standard: {} } }, special: { items: { special: {} } } };
  const prior = { id: oldArchiveId, build: "6035000" };
  writeData("current-patch", current);
  writeData("hero-stats", heroes);
  writeData("item-wearers", equipment.standard);
  writeData("special-item-wearers", equipment.special);
  writeData("guide-family-stats", family);
  writeData("comp-trends", {});
  writeData("stats-history", [prior]);
  const git = (...args) => execFileSync("git", args, { cwd: repo });
  git("init", "--quiet");
  git("add", "site");
  git("-c", "user.name=Data Refresh Test", "-c", "user.email=refresh@example.invalid", "commit", "--quiet", "-m", "published");
  writeFileSync(receipt, JSON.stringify({ profile: "fast", modules, archiveId }));
  const entry = { id: archiveId, channel: "pbe", season: "s19", date: heroes.date,
    build: current.build, metaTft: current.metaTftPatch };
  writeData("stats-history", [entry, prior]);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "heroes.json"), JSON.stringify(heroes));
  writeFileSync(join(directory, "equipment.json"), JSON.stringify(equipment));
  const verify = () => execFileSync(process.execPath, [guard, "verify", "--profile", "fast", "--receipt", receipt],
    { encoding: "utf8", stdio: "pipe" });
  assert.match(verify(), /stats-history\.json.*heroes\.json|heroes\.json.*stats-history\.json/);
  writeData("stats-history", [entry, { ...prior, label: "unexpected history change" }]);
  assert.throws(verify, error => error.status === 1 && /其他历史改动/.test(error.stderr));
  writeData("stats-history", [entry, prior]);
  writeFileSync(join(directory, "equipment.json"), JSON.stringify({ ...equipment, special: {} }));
  assert.throws(verify, error => error.status === 1 && /归档文件与本轮采集快照不一致/.test(error.stderr));
});

test("an edited module must align to the active batch and preserve available build metadata", () => {
  const files = ["site/data/guide-family-stats.json"];
  const summary = entry => ({
    ok: true, currentPatch: { patch: "19.1c", build: "6035832" },
    modules: [{ id: "guide-family-stats", file: "data/guide-family-stats.json", patch: "19.1c",
      build: "6035832", alignment: "aligned", ...entry }],
  });
  assert.doesNotThrow(() => verifyAlignment(files, summary({})));
  assert.throws(() => verifyAlignment(files, summary({ build: null })), /未对齐/);
  assert.throws(() => verifyAlignment(files, summary({ build: "6037882" })), /未对齐/);
  assert.throws(() => verifyAlignment(files, summary({ alignment: "lagging" })), /未对齐/);
  assert.throws(() => verifyAlignment(files, { ...summary({}), ok: false }), /状态摘要/);
});

test("the all profile requires a receipt and a valid status for every selected collector even without a diff", () => {
  const modules = automaticRefreshModules("all");
  const summary = {
    ok: true,
    currentPatch: { patch: "19.1c", build: "6035832" },
    modules: modules.map(id => ({ id, file: `data/${id}.json`, patch: "19.1c", build: "6035832", alignment: "aligned" })),
  };
  const complete = { profile: "all", modules };
  assert.ok(modules.includes("emblem-stats"));
  assert.ok(!modules.includes("patch-recommendation-stats"));
  assert.doesNotThrow(() => verifyCollectedModules("all", complete, summary));
  assert.throws(() => verifyCollectedModules("all", undefined, summary), /采集回执/);
  assert.throws(() => verifyCollectedModules("all", { ...complete, profile: "daily" }, summary), /采集回执/);
  assert.throws(() => verifyCollectedModules("all", { ...complete, modules: modules.filter(id => id !== "emblem-stats") }, summary), /未完整.*emblem-stats/);
  assert.throws(() => verifyCollectedModules("all", { ...complete, modules: [...modules, modules[0]] }, summary), /重复或意外/);
  assert.throws(() => verifyCollectedModules("all", complete, {
    ...summary, modules: summary.modules.filter(module => module.id !== "emblem-stats"),
  }), /emblem-stats.*未对齐/);
});

test("auto-refresh continuity blocks dropped bindings, baseline losses, and incomplete trend batches", () => {
  const row = (clusterId, sectionId, teamId, extra = {}) => ({
    clusterId, sectionId, teamId, games: 250, mean: 4.15, ...extra,
  });
  const baseRows = [
    row("429002", "sample-block-0243", "t-viego"),
    row("429018", "sample-block-1110", "t-jinx"),
    row("429003", "sample-block-0051", "t-jhin"),
    row("429055", "sample-block-0235", "t-zeri"),
    row("429033", "sample-block-0064", "t-kennen", { heroAugment: true }),
  ];
  const baseline = { ...family, patch: "19.1c", rows: baseRows, smallSamples: [] };
  const candidate = { ...baseline, updatedAt: "2026-11-26T12:00:00Z" };
  const bindings = { model: 429, rows: baseRows.map(({ clusterId, sectionId, teamId }) => ({ clusterId, sectionId, teamId })) };
  const batchId = "429|19.1c|3|2026-11-26T12:00:00.000Z";
  const trend = {
    batches: [{ id: batchId, model: 429, capturedAt: candidate.updatedAt }],
    series: baseRows.filter(r => !r.heroAugment).map(r => ({
      id: `${r.sectionId}:${r.teamId}`,
      points: [{ batchId, clusterId: r.clusterId, games: r.games, mean: r.mean }],
    })),
  };

  assert.doesNotThrow(() => verifyFamilyContinuity(baseline, candidate, {
    bindings, trend, checkTrends: true, familyChanged: true,
  }));

  // Missing bound cluster (429002 dropped) -> hard fail
  const droppedViego = { ...candidate, rows: baseRows.slice(1) };
  assert.throws(() => verifyFamilyContinuity(baseline, droppedViego, { bindings }), /缺少已绑定分组.*429002/);
  assert.throws(() => verifyFamilyContinuity(baseline, droppedViego, {}), /较已发布基线丢失分组.*429002/);

  const isolatedViego = { ...droppedViego, isolatedBindings: [{ clusterId: "429002" }] };
  assert.doesNotThrow(() => verifyFamilyContinuity(baseline, isolatedViego, {
    bindings, trend: { ...trend, series: trend.series.slice(1) }, familyChanged: true,
  }));
  assert.throws(() => verifyFamilyContinuity(baseline, isolatedViego, {
    bindings, trend, familyChanged: true,
  }), /仍包含隔离体系采样点/);
  assert.throws(() => verifyFamilyContinuity(baseline, { ...isolatedViego, rows: candidate.rows }, { bindings }), /仍有现行战绩/);
  const twoIsolated = { ...isolatedViego, rows: baseRows.slice(2),
    isolatedBindings: [...isolatedViego.isolatedBindings, { clusterId: "429018", reviewHold: true }] };
  assert.throws(() => verifyFamilyContinuity(baseline, twoIsolated, { bindings }), /超过上限/);
  const withHold = { ...bindings, rows: bindings.rows.map(row =>
    row.clusterId === "429018" ? { ...row, reviewHold: true } : row) };
  assert.doesNotThrow(() => verifyFamilyContinuity(baseline, twoIsolated, { bindings: withHold }));
  assert.throws(() => verifyFamilyContinuity(baseline, candidate, { bindings: withHold }), /必须保持隔离/);

  const older = { batchId: "old", clusterId: "429002" };
  const middle = { batchId: "middle", clusterId: "429002" };
  const historical = points => ({ ...trend, series: [{ ...trend.series[0], points }, ...trend.series.slice(1)] });
  const compareHistorical = points => verifyFamilyContinuity(baseline, isolatedViego, {
    bindings, publishedTrend: historical([older]), trend: historical(points), familyChanged: true,
  });
  assert.doesNotThrow(() => compareHistorical([older]));
  assert.throws(() => compareHistorical([older, middle]), /429002.*middle/);

  // Moving to smallSamples (<100 games) is allowed without tripping missing-binding breaker
  const smallZeri = {
    ...candidate,
    rows: baseRows.filter(r => r.clusterId !== "429055"),
    smallSamples: [{ ...baseRows[3], games: 40 }],
  };
  assert.doesNotThrow(() => verifyFamilyContinuity(baseline, smallZeri, { bindings }));

  // Trend batch missing one regular comp's point -> hard fail even if comp-trends.json was not staged (checkTrends: false, familyChanged: true)
  const incompleteTrend = { ...trend, series: trend.series.slice(1) };
  assert.throws(() => verifyFamilyContinuity(baseline, candidate, {
    bindings, trend: incompleteTrend, checkTrends: false, familyChanged: true,
  }), /缺少活跃体系采样点.*sample-block-0243:t-viego/);

  // Binding model mismatch must throw instead of silently degrading
  assert.throws(() => verifyFamilyContinuity(baseline, candidate, {
    bindings: { ...bindings, model: 430 },
  }), /候选体系模型与绑定映射表不一致/);

  // Cross-subpatch early refresh with <4 qualified rows (rest in smallSamples) must not false-trip
  const earlyNextPatch = {
    ...candidate,
    patch: "19.1d",
    rows: baseRows.slice(0, 2),
    smallSamples: baseRows.slice(2).map(r => ({ ...r, games: 20 })),
  };
  assert.doesNotThrow(() => verifyFamilyContinuity(baseline, earlyNextPatch, { bindings }));
});

test("refresh alert probe flags missing bound clusters and homepage recommendations without needing local review.json", () => {
  const familyStats = {
    set: "TFTSet19", queue: "PBE", patch: "19.1c", build: "6035832", model: 429,
    updatedAt: "2026-11-26T12:00:00Z",
    rows: [{ clusterId: "429018", sectionId: "sample-block-1110", name: "爵士金克丝", games: 8000, mean: 4.12 }],
    smallSamples: [],
  };
  const bindings = {
    model: 429,
    rows: [
      { clusterId: "429018", sectionId: "sample-block-1110", name: "爵士金克丝" },
      { clusterId: "429002", sectionId: "sample-block-0243", name: "六舞者佛耶戈" },
    ],
  };
  const recommendations = {
    seasonId: "s19-pbe",
    build: "6035832",
    entries: [
      { sectionId: "sample-block-1110", status: "recommended" },
      { sectionId: "sample-block-0243", status: "recommended" },
    ],
  };
  const report = summarizeRefresh({
    current,
    trends: { batches: [{ id: "b1", capturedAt: "2026-11-26T12:00:00Z", patch: "19.1c", build: "6035832", model: 429 }] },
    family: familyStats,
    bindings,
    recommendations,
  });
  assert.equal(report.needsAttention, true);
  assert.ok(report.alerts.some(alert => /已绑定体系缺失战绩.*429002 六舞者佛耶戈/.test(alert)));
  assert.ok(report.alerts.some(alert => /首页推荐阵容缺少有效体系战绩.*sample-block-0243/.test(alert)));
  assert.match(formatDotSummary(report), /^● 待核对/);
});

test("refresh diagnostics distinguish stronger variants from missing comparable samples", () => {
  const reference = { title: "当前主阵", sample: { scope: "核心均名", mean: 4.50, games: 1100 } };
  const candidate = { title: "独立变阵", sample: { scope: "核心均名", mean: 4.25, games: 1200 } };
  const better = { title: "同口径攻略", main: reference, candidate, reason: "better", delta: .25 };
  const missing = { title: "待补攻略", main: reference, candidate, reason: "missing" };
  const report = summarizeRefresh({ current, family, trends: {}, mainSuggestions: [missing, better] });
  assert.deepEqual(report.mainSuggestions, [better]);
  assert.deepEqual(report.missingMainSamples, [missing]);
  const summary = formatDotSummary(report);
  assert.match(summary, /有 1 篇攻略建议换主阵（同口径攻略）/);
  assert.match(summary, /有 1 篇攻略待补同口径样本（待补攻略）/);
  const sections = refreshSummaryMarkdown(report).split("### ");
  const suggestions = sections.find(section => section.startsWith("建议换主阵"));
  const missingSamples = sections.find(section => section.startsWith("待补同口径样本"));
  assert.match(suggestions, /同口径攻略.*比 当前主阵 低 0\.25/);
  assert.doesNotMatch(suggestions, /待补攻略/);
  assert.match(missingSamples, /待补攻略.*主阵暂无同口径样本/);
  assert.doesNotMatch(missingSamples, /同口径攻略/);
});

test("a single interrupted installation can resume its exact slot, but never a data rejection or another recovery", async () => {
  const request = { dispatchSlot: "2026-12-02T12:00Z", dispatchProfile: "fast", recover: true, now: Date.parse("2026-12-02T12:03:00Z") };
  const interrupted = { name: "refresh", conclusion: "failure", steps: [claimedFastSlot,
    { name: "Install Playwright Chromium", conclusion: "failure" }] };
  const api = (jobs, status = "completed") => ({ repository: "example/site", token: "test", runId: "9",
    fetcher: async url => Response.json(url.includes("/workflows/") ?
      { workflow_runs: [{ id: 1, status }], total_count: 1 } : { jobs, total_count: jobs.length }) });
  assert.equal((await planRegularSlot(request, api([interrupted]))).slot.key, request.dispatchSlot);
  await assert.rejects(planRegularSlot(request, api([interrupted, interrupted])), /续跑一次/);
  await assert.rejects(planRegularSlot(request, api([interrupted], "in_progress")), /在途/);
  const collected = { name: "Collect verified data for local review", conclusion: "success" };
  await assert.rejects(planRegularSlot(request, api([{ ...interrupted, steps: [...interrupted.steps, collected] }])), /回执/);
  await assert.rejects(planRegularSlot(request, api([{ ...interrupted, steps: [claimedFastSlot,
    { ...collected, conclusion: "failure" }] }])), /门禁失败/);
  await assert.rejects(planRegularSlot({ ...request, dispatchSlot: "auto" }, api([interrupted])), /明确 UTC/);
});
