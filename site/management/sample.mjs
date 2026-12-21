import { usedPopulation } from "../domain/team.ts";
import { sampleKey } from "../domain/pilot-content.ts";

// Same window and exact roster check as scripts/guide_stats_window.py and refresh-guide-distributions.py.
export function queryFor(board, sheet, meta) {
  const {patch,ids,itemIds}=meta;
  if(patch.build!==board.build || patch.seasonId!==board.edition) throw Error("补丁已变更");
  const fixed=sheet.pieces.map(p=>ids[p.unitId]).sort();
  if(fixed.some(id=>!id)||new Set(fixed).size!==fixed.length) throw Error("未匹配到英雄编号");
  const flex=board.team.flexSlots?.length??0;
  const q=new URLSearchParams({queue:String(patch.queue),patch:patch.metaTftPatch.patch,b_patch:patch.metaTftPatch.bPatch??"",
    days:String(patch.patchWindowDays),rank:[patch.tierFilter].flat().sort().join(","),
    formatnoarray:"true",compact:"true",permit_filter_adjustment:"false",
    level:String(usedPopulation(sheet.pieces)+flex),duplicate_unit_count:"0"});
  for(const id of fixed) q.append("unit_unique",id+"-1");
  const gear=new Set();
  function requireItem(item,recipient){
    if(!itemIds[item]||!recipient||!fixed.includes(ids[recipient])) throw Error("请核对必备装备与佩戴者");
    gear.add(ids[recipient]+"-1&"+itemIds[item]+"-1");
  }
  for(const c of [...board.shared,...sheet.conditions]) if(c.kind==="required"){
    if(c.augmentId) q.append("augment",c.augmentId);
    else requireItem(c.itemId,c.recipientId);
  }
  for(const p of sheet.pieces) for(const id of p.items)
    if(["emblem","team-size"].includes(board.catalog.items[id])) requireItem(id,p.unitId);
  [...gear].sort().forEach((value,i)=>q.append("sf[0][and]["+i+"][unit_item_unique]",value));
  return {fixed,flex,params:q.toString(),build:patch.build,patch:patch.label,
    signature:JSON.stringify([patch.build,sampleKey(sheet,board.catalog),q.toString()])};
}

export async function collect(query, get=fetch) {
  const res=await get("https://api-hc.metatft.com/tft-explorer-api/"+(query.flex?"total":"exact_units_traits2")+"?"+query.params,
    {redirect:"manual",signal:AbortSignal.timeout(14000),headers:{Accept:"application/json"}});
  if(!res.ok) throw Error("上游暂不可用 "+res.status);
  const {data,filter_adjustment}=await res.json();
  if(!Array.isArray(data)||filter_adjustment||query.flex&&data.length>1) throw Error("来源调整了查询条件");
  const counts=Array(8).fill(0);
  for(const row of data){
    if(!query.flex){
      if(typeof row.units_traits!=="string" || !row.units_traits.includes("|")) throw Error("缺少名单");
      const roster=row.units_traits.split("|")[0].split("&").sort();
      if(roster.join("&")!==query.fixed.join("&")) continue;
    }
    const a=row.placement_count;
    if(!Array.isArray(a)||a.length!==8||a.some(n=>!Number.isSafeInteger(n)||n<0)||
      row.total_games!=null&&row.total_games!==a.reduce((x,y)=>x+y,0)) throw Error("名次与样本数不符");
    a.forEach((n,i)=>counts[i]+=n);
  }
  return {counts,at:Date.now(),build:query.build,patch:query.patch,flex:!!query.flex};
}

const keyPath = id=>'$.boards."'+id+'"';
export async function drain(db, id, get=fetch) {
  const now=Date.now();
  const job=await db.prepare(`UPDATE collection SET due=?,failed=0,attempt=attempt+1 WHERE id=(
    SELECT id FROM collection WHERE due<=? AND (? IS NULL OR id=?) ORDER BY due LIMIT 1)
    RETURNING *`).bind(now+90000,now,id??null,id??null).first();
  if(!job) return;
  const path=keyPath(job.id);
  try {
    const sample=await collect(JSON.parse(job.query),get);
    // A newer save atomically replaces both the public board and its job. Never write to a superseded board.
    await db.batch([
      db.prepare(`UPDATE feed SET body=json_set(body,?,json(?)) WHERE edition=? AND
        json_extract(body,?)=? AND EXISTS(SELECT 1 FROM collection WHERE id=? AND rev=? AND query=?)`)
        .bind(path+".sample",JSON.stringify(sample),job.edition,path+".version",job.rev,job.id,job.rev,job.query),
      db.prepare("DELETE FROM collection WHERE id=? AND rev=? AND query=?").bind(job.id,job.rev,job.query)
    ]);
    return sample;
  }catch(error){
    console.warn("阵容战绩稍后重试",error instanceof Error?error.name:"unknown",error?.message?.split("https:")[0].slice(0,90));
    const delay=Math.min(3600,60*2**Math.min(6,job.attempt));
    await db.prepare("UPDATE collection SET due=?,failed=1 WHERE id=? AND rev=? AND query=?")
      .bind(now+delay*1000,job.id,job.rev,job.query).run();
  }
}
