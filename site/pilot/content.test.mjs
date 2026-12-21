import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { candidate } from "./base.mjs";
import { start } from "./runtime.mjs";
import { backup, restoreEmpty } from "./archive.mjs";
import { save, published, state, pendingSample, matchesSample } from "./storage.mjs";
import { scope, preflight } from "../domain/position-pilot.ts";
import { checkedSheet, mergeSheet, sameSheet, needsSample } from "../domain/pilot-content.ts";

test("one board, strict edits, independent fields and replacement conflicts", async () => {
  const { sheet, catalog } = await candidate();
  for (const alter of [
    s=>s.pieces.pop(), s=>s.pieces[4].alternate.items.push("unknown"), s=>s.pieces[0].position=1,
    s=>s.pieces[1].unitId="jinx", s=>s.pieces[1].unitId="baron-nashor",s=>s.pieces[1].unitId="missing",
    s=>s.pieces[1].items=["bogus"], s=>s.pieces[1].stars=4, s=>s.pieces[0].items.push(s.pieces[0].items[1]),
    s=>s.conditions=[{itemId:"bogus",recipientId:"jinx",kind:"required"}],
    s=>s.notes="  ", s=>s.copy.opening="<b>markup</b>", s=>s.copy.inject="extra", s=>s.source="fake",
  ]) {
    const edit=structuredClone(sheet);alter(edit);
    assert.throws(()=>checkedSheet(edit,sheet,catalog));
  }
  const mine = structuredClone(sheet), next=structuredClone(sheet);
  mine.pieces[3].stars=3; mine.pieces[3].items[1]="TFT_Item_GargoyleStoneplate"; mine.notes="八级搜主力。";
  next.pieces[3].position=22; next.copy.step2="前排质量不够留在八级。";
  assert.equal(needsSample(sheet,mine,catalog),false);
  const merged=mergeSheet(sheet,mine,next,catalog);
  assert.equal(merged.pieces[3].position,22);
  assert.equal(merged.pieces[3].stars,3);
  assert.equal(merged.copy.step2,next.copy.step2);
  assert.equal(merged.notes,mine.notes);
  next.notes="另一个版本";assert.equal(mergeSheet(sheet,mine,next,catalog),null);
  next.notes=sheet.notes;next.pieces[3].unitId="elise";
  assert.equal(mergeSheet(sheet,mine,next,catalog),null);
});

test("D1 preserves extended drafts and history, one current sample request, no stale matches", async t=>{
  const dir=await mkdtemp(join(tmpdir(),"pilot-content-"));
  const first=await start({ui:false,sockets:false}), second=await start({ui:false,sockets:false});
  t.after(async()=>{await first.mf.dispose();await second.mf.dispose();await rm(dir,{recursive:true,force:true});});
  const {db,board}=first;
  const run=(revision,layout,action="publish",extra={})=>save(db,board,{scope,revision,action,
    baseline:board.baseline,operation:crypto.randomUUID(),...(layout?{layout}:{}),...extra});
  const edit=structuredClone(board.sheet);
  edit.notes="先升八再补前排。";edit.pieces[3].stars=3;edit.pieces[3].items.pop();
  const op = crypto.randomUUID();
  await run(0,edit,"draft");assert.equal(await published(db),null);
  assert.ok(sameSheet((await state(db,board)).draft.layout,edit));
  await run(1,edit,"publish",{operation:op});
  assert.equal((await run(1,edit,"publish",{operation:op})).repeated,true);
  assert.equal(await pendingSample(db,board),null);
  const itemId=Object.keys(board.catalog.items).find(i=>board.catalog.items[i]==="artifact");
  edit.conditions=[{kind:"required",itemId,recipientId:"jinx"}];
  await run(2,edit);
  const job=await pendingSample(db,board);
  assert.equal(job.version,3);assert.ok(await matchesSample(db,board,job));
  edit.pieces[1].unitId="elise";
  await run(3,edit);
  assert.equal(await matchesSample(db,board,job),false);
  assert.equal((await pendingSample(db,board)).version,4);
  await assert.rejects(run(3,edit),e=>e.status===409);
  assert.equal(preflight(board.team,await published(db),board.sheet),"overlay");
  const file=join(dir,"backup"),key=crypto.randomUUID();
  await backup(db,board,file,key);await restoreEmpty(second.db,file,key);
  assert.deepEqual(await published(second.db),await published(db));
  await run(4,null,"restore",{target:2});
  assert.equal(await pendingSample(db,board),null);assert.equal((await published(db)).layout.pieces[1].unitId,"braum");
  assert.equal((await published(db)).layout.pieces[3].stars,3);
  await run(5,null,"restore",{target:0});
  assert.equal((await published(db)).version,6);
  assert.equal(preflight(board.team,await published(db),board.sheet),"included");
});
