import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import test from "node:test";

test("研究早报离线回归 · 选题、四档对照、完整桌与回合互证", () => {
  const [python, ...args] = process.platform === "win32" ? ["py", "-3"] : ["python3"];
  const run = spawnSync(python, [...args, "-S", "-B", "-X", "utf8",
    "-m", "unittest", "discover", "-s", "tests", "-p", "test_research*.py"], { encoding: "utf8" });
  assert.equal(run.status, 0, run.error?.message || run.stderr + run.stdout);
  assert.match(run.stderr, /Ran [1-9]\d* tests?/);
});
