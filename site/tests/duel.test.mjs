import test from "node:test";
import assert from "node:assert/strict";
import { duelCell, duelDistance, duelKey, duelMove, duelMirror, duelOpenings, duelPressure, duelRange, duelTimeline } from "../domain/duel.ts";
import { duelAdvice } from "../domain/duel-advice.ts";
import { spellView } from "../domain/duel-spells.ts";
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

const unit = (frame, id) => frame.results.find(r => r.source.unitId === id);
const cells = frame => frame.results.map(r => r.source.cell).sort((a, b) => a - b);

test("the two eight-unit boards reserve empty neighbouring hexes, recheck blocked walkers and retain initial ties", () => {
  const { ally, enemy } = fixture();
  for (const mine of [ally, duelMirror(ally)]) for (const theirs of [enemy, duelMirror(enemy)]) {
    const board = { ally: mine, enemy: theirs };
    const frames = duelTimeline(board);
    assert.deepEqual(frames[0].results, duelOpenings(board));
    const reversed = duelTimeline({ ally: [...mine].reverse(), enemy: [...theirs].reverse() });
    assert.deepEqual(reversed.map(f => [...f.moves]), frames.map(f => [...f.moves]));
    assert.equal(frames.at(-1).stop, "settled");
    for (const [i, frame] of frames.entries()) {
      assert.equal(new Set(cells(frame)).size, 16);
      assert.equal(frame.moves.size, new Set(frame.moves.values()).size);
      for (const r of frame.results) {
        const from = r.source.cell;
        const to = frame.moves.get(from);
        for (const target of r.targets) {
          assert.notEqual(target.side, r.source.side);
          assert.equal(duelDistance(from, target.cell).hex <= r.range, r.steps === 0);
        }
        if (to !== undefined) {
          assert.ok(r.steps > 0);
          assert.equal(duelDistance(from, to).hex, 1);
          assert.ok(!cells(frame).includes(to), "do not follow another unit through a just-vacated hex");
        }
        if (frames[i + 1]) {
          const next = frames[i + 1].results.find(n => duelKey(n.source) === duelKey(r.source));
          assert.equal(next.source.cell, to ?? from);
          assert.equal(next.source.position, r.source.position, "the authored slot remains intact across the seam");
        }
      }
    }
  }
  const frames = duelTimeline({ ally, enemy });
  assert.equal(unit(frames[0], "gwen").reason, "blocked");
  assert.equal(unit(frames[0], "kennen").reason, "blocked");
  assert.equal(unit(frames[0], "qiyana").targets.length, 2);
  assert.ok(frames[0].waiting.length > 0);
  assert.equal(unit(frames[1], "gwen").steps, 1);
  assert.equal(unit(frames[2], "gwen").steps, 0);
  assert.ok(frames.some(f => unit(f, "kennen").steps === 0));
  assert.deepEqual({ ally, enemy }, fixture());
});

test("ranged units hold when in range, unknown and random targeting never acquire invented paths", () => {
  const sides = { ally: [piece("jinx", 27), piece("unknown", 22), piece("ashe", 25, ["DA_Artifact_Fishbones"])],
    enemy: [piece("leona", 0)] };
  const frames = duelTimeline(sides);
  assert.ok(frames.length > 1);
  for (const frame of frames) {
    for (const id of ["jinx", "unknown", "ashe"]) assert.equal(unit(frame, id).source.cell, unit(frames[0], id).source.cell);
    assert.equal(unit(frame, "jinx").steps, 0);
    assert.equal(unit(frame, "unknown").reason, "unknown");
    assert.equal(unit(frame, "ashe").reason, "random");
  }
  assert.ok(unit(frames.at(-1), "leona").source.cell >= 28);
  const overrides = new Map([[duelKey(unit(frames[0], "jinx").source), 1]]);
  assert.ok(duelTimeline(sides, overrides)[0].moves.has(55));
  const empty = { ally: sides.ally, enemy: [] };
  assert.equal(duelTimeline(empty).length, 1);
  assert.equal(duelAdvice(empty, new Map(), duelTimeline(empty)), undefined);
});

test("one-hex trials free Gwen earlier and redistribute sole opening targets on either enemy orientation", () => {
  const original = fixture();
  for (const [enemy, tank, to, relieved] of [[original.enemy, "tibbers", 12, "leona"],
    [duelMirror(original.enemy), "elise", 8, "shyvana"]]) {
    const sides = { ally: original.ally, enemy };
    const frames = duelTimeline(sides);
    const tip = duelAdvice(sides, new Map(), frames);
    assert.equal(tip.piece.unitId, tank);
    assert.equal(tip.to, to);
    assert.equal(tip.ready.piece.unitId, "gwen");
    assert.deepEqual([tip.ready.before, tip.ready.step], [2, 1]);
    assert.equal(tip.ready.target.unitId, "gragas");
    assert.equal(tip.relief.piece.unitId, relieved);
    assert.deepEqual([tip.relief.before, tip.relief.after], [3, 2]);
    assert.equal(tip.cost.piece.unitId, tank);
    assert.deepEqual([tip.cost.before, tip.cost.after], [0, 1]);
    const moved = duelMove(sides.ally, tip.piece.position, tip.to);
    const trial = duelTimeline({ ally: moved, enemy });
    assert.equal(unit(trial[1], "gwen").steps, 0);
    assert.deepEqual(names(unit(trial[1], "gwen")), ["gragas"]);
    const pressure = duelPressure(trial[0].results).find(r => r.source.unitId === relieved);
    assert.deepEqual([pressure.single, pressure.tied], [2, 1]);
    assert.deepEqual(duelMove(moved, tip.to, tip.piece.position), sides.ally);
  }
  assert.deepEqual(original, fixture());
});

test("frontline advice requires real redistribution and rejects exposing a ranged carry", () => {
  const enemy = [piece("vi", 2), piece("pyke", 3)];
  const advise = partner => {
    const boards = { ally: [piece(partner, 2), piece("rell", 4)], enemy };
    return duelAdvice(boards, new Map(), duelTimeline(boards));
  };
  const tip = advise("braum");
  assert.equal(tip.ready, undefined);
  assert.deepEqual([tip.relief.piece.unitId, tip.relief.before, tip.relief.after], ["rell", 2, 1]);
  assert.deepEqual([tip.cost.piece.unitId, tip.cost.before, tip.cost.after], ["braum", 0, 1]);
  assert.deepEqual([tip.delay.piece.unitId, tip.delay.before, tip.delay.after], ["rell", 0, 1]);
  assert.equal(advise("jinx"), undefined);
});

const jazz = () => [piece("alistar", 5), piece("galio", 3), piece("swain", 1), piece("locke", 4),
  piece("pyke", 2), piece("aurora", 24), piece("mel", 23), piece("bard", 21)];

test("Aurora previews a four-hex blink, separates grazes, and allows a pinned origin and direction", () => {
  const jazzPieces = jazz(), jinxPieces = fixture().ally;
  for (const [ally, enemy] of [[jazzPieces, jinxPieces], [jinxPieces, jazzPieces]]) {
    const frame = duelTimeline({ ally, enemy })[0];
    const pieces = frame.results.map(r => r.source);
    const source = pieces.find(p => p.unitId === "aurora" && p.position === 24);
    const sweep = spellView(frame, source, {});
    assert.equal(sweep.landing, ally === jazzPieces ? 40 : 15);
    assert.equal(sweep.jump, 3);
    assert.deepEqual(sweep.hits.map(p => p.unitId).sort(), ["jinx", "shyvana", "tibbers"]);
    assert.deepEqual(sweep.grazes.map(p => p.unitId).sort(), ["gwen", "leona"]);
    assert.ok(sweep.choices.every(cell => !pieces.some(p => p.cell === cell) && duelDistance(cell, source.cell).hex <= 4));
    const landing = sweep.choices.find(cell => duelDistance(cell, source.cell).hex === 4);
    const target = pieces.find(p => p.unitId === "elise");
    const manual = spellView(frame, source, { landing, target: duelKey(target) });
    assert.ok(manual.aimed && manual.pinned && manual.hits.includes(target));
    assert.equal(manual.landing, landing);
    assert.equal(manual.jump, 4);
    assert.deepEqual(spellView(frame, source, { landing: target.cell, target: duelKey(source) }), sweep);
    assert.equal(spellView(frame, target, {}), undefined);
  }
});

test("Alistar uses a three-hex radius around the target and labels a fallback if targeting is random", () => {
  const ally = jazz(), enemy = fixture().ally;
  const frame = duelTimeline({ ally, enemy })[0];
  const bull = frame.results.find(r => r.source.unitId === "alistar");
  const attack = names(bull);
  const slam = spellView(frame, bull.source, {});
  assert.equal(slam.target.unitId, "shyvana");
  assert.equal(slam.hits.length, 7);
  const jinx = frame.results.find(r => r.source.unitId === "jinx").source;
  const manual = spellView(frame, bull.source, { target: duelKey(jinx) });
  assert.equal(manual.hits.length, 3);
  assert.ok(manual.hits.every(p => p.side === "enemy"));
  for (let cell = 0; cell < 56; cell++)
    assert.equal(manual.area.includes(cell), duelDistance(jinx.cell, cell).hex <= 3);
  assert.deepEqual(names(bull), attack);
  const random = duelTimeline({ ally: [piece("alistar", 5, ["DA_Artifact_Fishbones"])], enemy })[0];
  const caster = random.results.find(r => r.source.unitId === "alistar").source;
  assert.equal(spellView(random, caster, {}).example, true);
  assert.equal(spellView(random, caster, { target: duelKey(jinx) }).example, false);
});
