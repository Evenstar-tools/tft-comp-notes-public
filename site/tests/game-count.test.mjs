import assert from "node:assert/strict";
import test from "node:test";
import { formatGameCount } from "../lib/game-count.ts";

test("formats game counts with an uppercase K from 1,000 onward", () => {
  const cases = [
    [0, "0"], [83, "83"], [797, "797"], [999, "999"],
    [1000, "1K"], [1049, "1K"], [1050, "1.1K"], [1100, "1.1K"],
    [4900, "4.9K"], [5300, "5.3K"], [6000, "6K"], [6900, "6.9K"],
    [10000, "10K"], [10100, "10.1K"], [20837, "20.8K"], [1469612, "1469.6K"],
  ];
  for (const [games, label] of cases) assert.equal(formatGameCount(games), label, String(games));
});

test("rounds to a whole count before applying the threshold and handles negative counts", () => {
  assert.equal(formatGameCount(999.49), "999");
  assert.equal(formatGameCount(999.5), "1K");
  assert.equal(formatGameCount(1049.5), "1.1K");
  assert.equal(formatGameCount(-83.5), "-83");
  assert.equal(formatGameCount(-1050), "-1K");
  assert.equal(formatGameCount(-1051), "-1.1K");
});

test("formats non-finite game counts as zero", () => {
  for (const games of [NaN, Infinity, -Infinity]) assert.equal(formatGameCount(games), "0");
});
