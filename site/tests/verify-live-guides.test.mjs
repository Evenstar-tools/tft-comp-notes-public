import assert from "node:assert/strict";
import { test } from "node:test";
import { compareGuideCatalog, verifyRenderedBoard } from "../scripts/verify-live-guides.mjs";

const guide = { sectionId: "lineup", teamId: "eight", guide: "示意攻略", board: "八级", units: ["a", "b"] };
const variant = { ...guide, teamId: "nine", board: "九级", units: ["a", "b", "c"] };

test("a same-size catalog still reports a lost variant and a mismatched roster", () => {
  const expected = { seasonId: "s19-pbe", boards: [guide, variant] };
  const changed = { seasonId: expected.seasonId, boards: [
    { ...guide, units: ["a", "c"] }, { ...variant, teamId: "another" },
  ] };
  const errors = compareGuideCatalog(expected, changed);
  assert.match(errors.join("\n"), /漏盘.*lineup\/nine/);
  assert.match(errors.join("\n"), /错配.*lineup\/eight.*units/);
  assert.match(errors.join("\n"), /多出.*lineup\/another/);
  assert.deepEqual(compareGuideCatalog(expected, { ...expected, boards: [variant, { ...guide, units: ["b", "a"] }] }), []);
});

test("guide readback requires the requested board marker on the visible grid", () => {
  const html = `<div class="read-board" data-guide-team-id="eight"><div class="board" aria-label="4 排 7 列阵容棋盘"></div></div>`;
  assert.ok(verifyRenderedBoard(html, guide));
  assert.ok(!verifyRenderedBoard(html, variant));
  assert.ok(!verifyRenderedBoard(`<script>${html}</script>`, guide));
  assert.ok(!verifyRenderedBoard(`<div class="read-board" data-guide-team-id="eight"></div><div aria-label="4 排 7 列阵容棋盘"></div>`, guide));
});

test("the same board id does not pass with different positions or loadouts", () => {
  const cells = Array.from({ length: 28 }, (_, position) => [position, null, null, null]);
  cells[4] = [4, ["a", 2, ["item-a"]], ["b", 1, []], null];
  cells[13][3] = "rainstick";
  const html = current => `<div class="read-board" data-guide-team-id="eight"><div class="board" aria-label="4 排 7 列阵容棋盘">` +
    current.map(cell => `<button data-read-board-cell="${JSON.stringify(cell).replaceAll('"', "&quot;")}"></button>`).join("") +
    "</div></div>";
  assert.ok(verifyRenderedBoard(html(cells), guide, undefined, cells));
  const moved = structuredClone(cells);
  moved[3] = [3, ...moved[4].slice(1)];
  moved[4] = [4, null, null, null];
  assert.ok(!verifyRenderedBoard(html(moved), guide, undefined, cells));
  moved[3] = [3, null, null, null];
  moved[4] = [4, ["a", 3, ["item-b"]], null, null];
  assert.ok(!verifyRenderedBoard(html(moved), guide, undefined, cells));
  assert.ok(!verifyRenderedBoard(html([]), guide, undefined, cells));
});
