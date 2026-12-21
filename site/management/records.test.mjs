import { test } from "node:test";
import assert from "node:assert/strict";
import { start } from "../pilot/runtime.mjs";
import { boardsForBuild } from "./catalog.mjs";
import { manageState,manageSave,context,feed } from "./records.mjs";
import { collect,queryFor,drain } from "./sample.mjs";
import { mergeSheet } from "../domain/pilot-content.ts";

test("all guides, shared prose, superseded samples, independent drafts and rollback",async t=>{
  const {boards,meta}=await boardsForBuild();
  const all=[...boards.values()];
  assert.ok(all.length>0);
  for(const board of all){
    assert.ok(mergeSheet(board.sheet,board.sheet,board.sheet,board.catalog),board.href);
    assert.equal(queryFor(board,board.sheet,meta).fixed.length,board.team.pieces.length);
  }
  const b=all.find(x=>x.href==="/guides/jazz-jinx?team=lv8");
  const sibling=all.find(x=>x.section===b.section&&x.id!==b.id);
  const {db,mf}=await start({ui:false,sockets:false});
  t.after(()=>mf.dispose());
  const read=async()=>JSON.parse(await feed(db,b.edition));
  const edit=async(board,action,revision,layout,extra={})=>{
    const ctx=await context(db,board);
    return manageSave(db,ctx,{scope:board.scope,baseline:ctx.board.baseline,operation:crypto.randomUUID(),action,revision,layout,...extra},meta);
  };
  const stale=await context(db,sibling);
  const sheet=structuredClone(b.sheet);
  sheet.pieces.find(p=>p.unitId==="braum").unitId="elise";
  const key=Object.keys(sheet.copy)[0];sheet.copy[key]="修改开局说明";
  await edit(b,"draft",0,sheet);
  assert.deepEqual((await read()).boards,{});
  const op=crypto.randomUUID();
  assert.equal((await edit(b,"publish",1,sheet,{operation:op})).queued,true);
  assert.equal((await edit(b,"publish",1,sheet,{operation:op})).repeated,true);
  await assert.rejects(edit(sibling,"publish",0,sibling.sheet,{baseline:stale.board.baseline}),e=>e.status===409);
  const other=await context(db,sibling);
  assert.equal(other.board.sheet.copy[key],sheet.copy[key]);
  const counts=[0,0,1,0,0,0,0,1];
  const result=q=>Response.json({data:[{units_traits:q.fixed.join("&")+"|x",placement_count:counts,total_games:2}]});
  const first=queryFor(b,sheet,meta);
  await assert.rejects(collect(first,async()=>Response.json({filter_adjustment:true,data:[]})));
  await drain(db,b.id,async()=>{
    sheet.pieces[0].unitId="ashe";
    await edit(b,"publish",2,sheet);
    return result(first);
  });
  assert.equal((await read()).boards[b.id].sample,null);
  await drain(db,b.id,async()=>result(queryFor(b,sheet,meta)));
  assert.deepEqual((await read()).boards[b.id].sample.counts,counts);
  sheet.pieces[0].stars=3;
  assert.equal((await edit(b,"publish",3,sheet)).queued,false);
  assert.deepEqual((await read()).boards[b.id].sample.counts,counts);
  await edit(b,"restore",4,null,{target:0});
  assert.equal((await read()).boards[b.id].changed,false);
  assert.equal((await manageState(db,await context(db,b))).current.layout.pieces[1].unitId,"braum");
});
