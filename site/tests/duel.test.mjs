import test from "node:test";
import assert from "node:assert/strict";
import { duelCell, duelDistance, duelKey, duelMove, duelMirror, duelOpenings, duelRange } from "../domain/duel.ts";
import { boardNeighbors } from "../domain/board-layout.ts";
import season from "../data/season.json" with { type: "json" };

const piece = (unitId, position, items = []) => ({ unitId, position, items, stars: 1, instanceId: unitId + position });
const names = result => result.targets.map(p => p.unitId).sort();
const fixture = () => ({
  ally: [piece("shyvana", 3), piece("leona", 4), piece("elise", 9), piece("gwen", 10),
    piece("tibbers", 11), piece("annie", 17), piece("aurora", 18), piece("jinx", 27)],
  enemy: [piece("qiyana", 0), piece("gragas", 1), piece("k-sante", 6), piece("graves", 12),
    piece("kennen", 13), piece("evelynn", 14), piece("ekko", 20), piece("aurora", 21)],
});

test("both halves retain editor adjacency; opposing fronts touch at the staggered seam", () => {
  for (const side of ["ally", "enemy"]) for (let p = 0; p < 28; p++) {
    const adjacent = Array.from({ length: 28 }, (_, i) => i)
      .filter(n => duelDistance(duelCell(side, p), duelCell(side, n)).hex === 1);
    assert.deepEqual(adjacent, boardNeighbors(p));
  }
  assert.equal(duelCell("enemy", 0), 27);
  assert.equal(duelCell("ally", 0), 28);
  assert.equal(duelDistance(31, 23).hex, 1);
  assert.equal(duelDistance(31, 24).hex, 1);
  assert.equal(duelDistance(31, 25).hex, 2);
});

test("eight-unit Jinx vs Qiyana retains both tank ties independent of list order, with ranged adjacency recheck", () => {
  const { ally, enemy } = fixture();
  for (const order of [ally, [...ally].reverse()]) {
    const rows = duelOpenings({ ally: order, enemy });
    const get = id => rows.find(r => r.source.unitId === id);
    assert.deepEqual(names(get("k-sante")), ["elise", "shyvana"]);
    assert.deepEqual(names(get("qiyana")), ["leona", "tibbers"]);
    for (const r of [get("k-sante"), get("qiyana")]) {
      assert.equal(r.range, 1);
      assert.equal(r.steps, 2);
      for (const t of r.targets) assert.deepEqual(duelDistance(r.source.cell, t.cell), { hex: 3, squared: 7 });
    }
    assert.equal(get("jinx").steps, 0);
    assert.equal(get("jinx").reason, "role");
    assert.deepEqual(names(get("jinx")), ["gragas"]);
    assert.equal(get("gwen").reason, "blocked");
    assert.equal(get("kennen").reason, "blocked");
  }
});

test("range and blocked paths do not assume a clear walk or a projectile blocker", () => {
  const { ally, enemy } = fixture();
  const gwen = ally.find(p => p.unitId === "gwen");
  const open = duelOpenings({ ally: [gwen], enemy })[0];
  assert.ok(open.steps > 0);
  const ranged = duelOpenings({ ally, enemy }, new Map([[duelKey(open.source), 5]])).find(r => r.source.unitId === "gwen");
  assert.equal(ranged.steps, 0);
  assert.ok(ranged.targets.length);
  assert.equal(duelOpenings({ ally, enemy: [] })[0].reason, "empty");
  assert.equal(duelOpenings({ ally: [piece("unknown", 1)], enemy })[0].reason, "unknown");
  assert.equal(duelOpenings({ ally: [piece("jinx", 1, ["DA_Artifact_Fishbones"])], enemy })[0].reason, "random");
  assert.equal(duelRange(piece("jinx", 1, ["DA_Artifact_RapidFireCannon"])), 5);
  for (const unit of season.units) assert.ok(duelRange(piece(unit.id, 0)) > 0, unit.id);
});

test("preview swaps, moves, mirrors and mirrored duels never mutate the editor board or its items", () => {
  const original = Object.freeze([Object.freeze(piece("jinx", 27, ["bow"])), Object.freeze(piece("leona", 4))]);
  const moved = duelMove(original, 27, 4);
  assert.deepEqual(moved.map(p => p.position), [4, 27]);
  assert.deepEqual(duelMove(moved, 4, 0).map(p => p.position), [0, 27]);
  assert.equal(duelMove(original, 27, 28), original);
  assert.deepEqual(duelMirror(duelMirror(original)), original);
  const rows = duelOpenings({ ally: original, enemy: original });
  assert.equal(new Set(rows.map(r => duelKey(r.source))).size, 4);
  assert.deepEqual(original, [piece("jinx", 27, ["bow"]), piece("leona", 4)]);
});
