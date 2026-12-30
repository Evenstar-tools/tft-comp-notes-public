import { mkdir, readFile, writeFile } from "node:fs/promises";
import { packPublicPagePayload } from "../server/public-page-payload.ts";
import { currentGuideSeason as season, prepareFamilyPublication, heroGuideIndex, itemUseIndex } from "../scripts/export-family-catalog.mjs";
import { sectionTeams, sharedConditionBoard } from "../domain/document-flow.ts";
import { boardPublicSlugFor, guidePublicSlug } from "../domain/guide-slugs.ts";
import { checkedSheet } from "../domain/pilot-content.ts";
import { editionScope } from "../domain/version-updates.ts";
import { marketFacts } from "./market-facts.mjs";
import { boardLayout } from "../domain/published-board-layout.ts";

const read = async name => JSON.parse(await readFile("data/" + name + ".json","utf8"));
export async function boardsForBuild() {
  const pub = prepareFamilyPublication(await read("public-preview"));
  const patch = await read("current-patch");
  const lookup = await read("conditional-gear-unit-ids");
  const ranked = await read("ranked-lookup/"+lookup.set+"-"+patch.metaTftPatch.patch+"-"+patch.build+"-zh_cn");
  const itemIds = {};
  for (const i of season.items) {
    const entry = ranked.items.find(row=>row.apiName===i.id) ?? ranked.items.find(row=>row.name===i.name);
    if(entry) itemIds[i.id] = entry.apiName;
  }
  const catalog = {live:true,units:season.units.map(u=>u.id),items:Object.fromEntries(season.items.map(i=>[i.id,i.category??""]))};
  const list = [], boards = new Map();
  for (const section of pub.sections) {
    const teams = sectionTeams(section);
    if (!teams.length) continue;
    const edition = editionScope((section.gameData ?? pub.season).id);
    if (edition!==patch.seasonId || !/^[\w-]+$/.test(section.id)) throw Error("攻略赛季或编号变更");
    // Generated equipment, embedded objects, classifications and credits are never editable as prose.
    const fields = {}, copy = {};
    let heading = "", n = 0;
    for (const b of section.blocks) {
      if (b.type==="heading") { heading=b.text??""; continue; }
      if (!["text","bullet","ordered"].includes(b.type) || !b.text?.trim() ||
        /^(棋盘配装|打法[：:]|作者[：:]|来源[：:])|https?:\/\/|\n/.test(b.text) ||
        b.elements?.some(e=>!e.text_run) || !/^[\w-]+$/.test(b.id) || b.text.length>300) continue;
      const key = "p_"+b.id;
      fields[key] = [b.id,n++===0?"开局与转阵":(heading || "攻略段落")+" · "+n];
      copy[key]=b.text;
    }
    const shared = sharedConditionBoard(section,teams)?.guideConditions ?? [];
    for (const team of teams) {
      const id=team.id, stage=team.mainStage??"late";
      const href="/guides/"+guidePublicSlug(section.id)+"?team="+boardPublicSlugFor(section,id);
      if(boards.has(id)||!/^[\w-]+$/.test(id)||!n||list.some(i=>i.href===href)) throw Error("无法定位 "+section.title+" "+team.name);
      const scope=[edition,section.id,id,stage].join("/");
      const blocked=[...Object.values(team.instrumentPositions??{}),...(team.flexSlots??[]).map(f=>f.position)];
      const rules={...catalog,blocked};
      const raw={pieces:team.pieces,notes:team.ownerNotes??team.notes??"",conditions:team.conditions??[],copy};
      let sheet;
      try{sheet=checkedSheet(raw,raw,rules);}catch(e){throw Error(section.title+" / "+team.name+" "+e.message)}
      const info={id,href,title:section.title,name:team.name,section:section.id,primary:id===(section.primaryTeamId??teams[0].id),
        heroes:team.pieces.map(p=>season.units.find(u=>u.id===p.unitId)?.name).join(" ")};
      list.push(info);
      boards.set(id,{...info,scope,edition,fields,team,base:boardLayout(team),sheet,catalog:rules,shared,build:patch.build});
    }
  }
  return {list,boards,rules:catalog,meta:{patch,ids:lookup.units,itemIds},pub};
}

export async function writeBoards(dir) {
  const catalog = await boardsForBuild();
  const {list,boards,meta,pub} = catalog;
  await mkdir(dir,{recursive:true});
  const save=(file,obj)=>writeFile(dir+"/"+file+".json",JSON.stringify(obj),"utf8");
  const names=Object.fromEntries(season.units.map(u=>[u.id,u.name]));
  const aliases=Object.fromEntries(season.units.map(u=>[u.id,u.id.toLowerCase().replace(/[^a-z0-9]+/g,"").slice(0,20)]));
  const categories=["八级运营","高费阵容","慢搜阵容","连胜成型阵容","条件定阵阵容","纹章阵容"];
  // Public refresh identifiers only. No management state or private reports in visitor assets.
  const {patch}=meta;
  const rank=[patch.tierFilter].flat().sort().join(",");
  const [history,family,placement,curated]=await Promise.all(["comp-trends","guide-family-stats","guide-placement","patch-recommendations"].map(read));
  const market=marketFacts({pub,season,patch,history,family,placement,curated});
  const latest=history.batches.findLast(b=>b.build===patch.build&&b.patch===patch.label&&
    b.rank===rank&&b.windowDays===patch.trendWindowDays);
  const daily=(await read("stats-history")).find(h=>h.channel==="ranked"&&h.season+"-live"===patch.seasonId&&
    h.rank===rank&&h.windowDays===patch.patchWindowDays&&h.id.startsWith("ranked-"+h.season+"-"+patch.label+"-"));
  const reviewed=await read("lineup-discoveries").catch(error=>{if(error.code!=="ENOENT")throw error});
  await save("refresh-window",{patch,daily:daily?.date,trend:latest?.id,at:latest?.capturedAt,
    reviewed:reviewed?.build===patch.build&&reviewed.patch===patch.label?reviewed.asOf:undefined});
  const itemNames=Object.fromEntries(season.items.map(i=>[i.id,i.name]));
  const researchTraits={
    units:season.units.map(({id,nameEn,traits})=>({id,nameEn,traits})),
    traits:season.traits.map(({id,name,thresholds,countMode,dynamic})=>({id,name,thresholds,countMode,dynamic})),
    items:season.items.filter(i=>i.traitId).map(({id,traitId})=>({id,traitId})),
  };
  await Promise.all([save("authoring",{catalog:catalog.rules,market,itemNames,researchTraits,
    edition:meta.patch.seasonId,build:meta.patch.build,names,aliases,categories}),save("index",list),save("cohort",meta),
    ...Array.from(boards,([id,b])=>save("board-"+id,b))]);
  const uses=itemUseIndex(pub),heroes=heroGuideIndex(pub.sections,season);
  for(const {id} of season.items){
    if(!/^[\w-]+$/.test(id))continue;
    const rows=uses.get(id)??[];
    await save("uses-"+id,{uses:rows});
    await save("packed-"+id,rows.length>2?{packed:packPublicPagePayload(rows)}:{uses:rows});
  }
  for(const {id} of season.units)if(/^[\w-]+$/.test(id))await save("hero-"+id,{guides:heroes[id]??[]});
  console.log("Published board sources:",list.length);
  return catalog;
}
