import assert from "node:assert/strict";
import test from "node:test";
import { changedFields, compareFields } from "../scripts/review-candidates.mjs";

test("candidate review matches the three original ice samples despite reordered rows and two new core filters", () => {
  const sample = (teamId, sampleScope, games) => ({ sectionId: "ocean-ashe-lulu",
    conditions: { kind: sampleScope.startsWith("core") ? "core" : "full", teamId }, sampleScope, games });
  const base = { records: [sample("six", "lv6", 8142), sample("eight", "lv8", 1200), sample("six", "core-one", 46291)] };
  const candidate = { records: [sample("eight", "lv8", 1355), sample("six", "core-two", 39380),
    sample("six", "lv6", 9145), sample("six", "core-one", 52345), sample("six", "core-three", 33862)] };
  const daily = { records: base.records.map(row => ({ ...row, games: row.games + 100 })) };
  const issues = compareFields(changedFields(base, candidate), changedFields(base, daily));
  assert.equal(issues.length, 3);
  assert.ok(issues.every(issue => issue.fields.join(",") === "games"));
  const other = { records: [...base.records, { ...sample("seven", "lv7", 9), sectionId: "rider-annie" }] };
  assert.deepEqual(compareFields(changedFields(base, candidate), changedFields(base, other)), []);
});

test("shared board edits separate independent fields, matching edits, and an edit versus a deletion", () => {
  const board = { id: "ice", pieces: [{ instanceId: "ashe", stars: 2, position: 6 }] };
  const before = { teams: [board] };
  const change = patch => changedFields(before, { teams: [{ ...board, pieces: [{ ...board.pieces[0], ...patch }] }] });
  assert.deepEqual(compareFields(change({ stars: 3 }), change({ position: 7 })), []);
  assert.deepEqual(compareFields(change({ stars: 3 }), change({ stars: 3 })), []);
  assert.deepEqual(compareFields(change({ stars: 3 }), change({ stars: 1 })),
    [{ target: "teams/ice/pieces/ashe", fields: ["stars"] }]);
  assert.deepEqual(compareFields(change({ stars: 3 }), changedFields(before, { teams: [] })),
    [{ target: "teams", fields: ["ice"] }]);
});
