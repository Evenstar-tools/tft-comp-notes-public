"use client";
import { useEffect, useState } from "react";
import type { Section } from "@/domain/document";
import type { Season, Team } from "@/domain/types";
import type { Sheet } from "@/domain/pilot-content";
import { mergePublishedBoardContent } from "@/domain/published-board-layout";
import { sectionTeams } from "@/domain/document-flow";
import { sameEdition } from "@/domain/version-updates";
import patch from "@/data/current-patch.json";
import { applySheet } from "@/server/pilot-projection";

import type { HomeFields } from "@/domain/owner-content";
type Release = {
  created?:{category:string;recordedAt:string;updatedAt:string;copy:Sheet["copy"]};
  version:number; section:string; primary?:boolean; title:string; name:string; build:string; base:Sheet; layout:Sheet;
  changed:boolean; sample?:{counts:number[];at:number;patch:string;build:string;flex:boolean};
};
type Data = { loaded?:boolean; failed?:boolean;home?:{version:number;fields:HomeFields}; boards: Record<string,Release>; stories: Record<string,{rev:number;changes:Record<string,[string,string]>}> };
const empty:Data={boards:{},stories:{}};
let request:Promise<Data>|undefined;

export function useGuideReleases(enabled=true):Data {
  const [data,setData]=useState(empty);
  useEffect(()=>{
    if(!enabled||process.env.NEXT_PUBLIC_TFT_LIVE_RELEASES!=="1")return;
    let active=true;
    const read=()=>{
      request??=fetch("/api/public/changes?edition="+encodeURIComponent(patch.seasonId),{
        credentials:"omit",cache:"no-store",signal:AbortSignal.timeout(4000)
      }).then(async response=>{
        if(!response.ok)throw Error();
        const value=await response.json();
        if(!value?.boards||!value?.stories)throw Error();
        return value as Data;
      }).finally(()=>{request=undefined});
      void request.then(value=>{if(active)setData({...value,loaded:true})}).catch(()=>{if(active)setData(last=>last.loaded?last:{...last,loaded:true,failed:true})});
    };
    const restore=(e:PageTransitionEvent)=>{if(e.persisted)read()};
    read();window.addEventListener("pageshow",restore);
    return ()=>{active=false;window.removeEventListener("pageshow",restore)};
  },[enabled]);
  return data;
}

export function sampleLabel(sample:NonNullable<Release["sample"]>,compact=false) {
  const n=sample.counts.reduce((a,b)=>a+b,0);
  if(!n)return "新阵容暂无样本";
  if(n<100)return n+" 场 · 样本较少";
  const mean=sample.counts.reduce((v,x,i)=>v+x*(i+1),0)/n;
  const top=sample.counts.slice(0,4).reduce((a,b)=>a+b,0)*100/n;
  return (compact?"":(sample.flex?"固定英雄":"固定名单")+" · "+sample.patch+" · ")+n+" 场 · 均名 "+mean.toFixed(2)+
    (compact?"":" · 前四 "+top.toFixed(1)+"% · 登顶 "+(100*sample.counts[0]/n).toFixed(1)+"%");
}

export function createdSections(data:Data):Section[] {
  return Object.entries(data.boards).flatMap(([id,r]):Section[]=>{
    if(!r.created)return [];
    const {category,recordedAt,updatedAt,copy}=r.created;
    const {pieces,notes,conditions}=r.layout;
    // Created boards have no static placement, even when another guide uses the same units.
    const sample=r.sample?.build===patch.build&&!r.sample.flex?r.sample:undefined;
    const team:Team={id,sectionId:r.section,name:r.name,category,recordedAt,updatedAt,revision:r.version,
      pieces,notes,ownerNotes:notes,conditions,mainStage:"late",publishedRosterChanged:true,publishedRosterNeedsReview:true,
      pilotApplied:{version:r.version,opening:copy.p_open,
        summary:sample?sampleLabel(sample,true):"新阵容战绩待更新",
        stats:sample?sampleLabel(sample):"新阵容战绩待更新"}};
    return [{id:r.section,title:r.title,category,recordedAt,strategyUpdatedAt:updatedAt,primaryTeamId:id,
      team,teams:[team],ownerOpening:copy.p_open,blocks:["p_open","p_play","p_alt"].filter(key=>copy[key])
        .map(key=>({id:key,type:"text",text:copy[key],elements:[{text_run:{content:copy[key]}}]}))}];
  });
}

export function releasedSection(input:Section,data:Data,season:Season) {
  const story=data.stories[input.id];
  if(!story||!sameEdition((input.gameData??season).id,patch.seasonId))return input;
  let section=input;
  const blocks=input.blocks.map(b=>{
    const edit=story.changes["p_"+b.id];
    if(!edit||edit[0]!==b.text)return b;
    return {...b,text:edit[1],elements:[{text_run:{content:edit[1]}}]};
  });
  section={...input,blocks};
  for(const team of sectionTeams(input)){
    const change=data.boards[team.id];
    if(!change||change.section!==input.id)continue;
    const {base,layout,version}=change;
    // Home previews replace instance IDs with numeric offsets. Recover stable IDs only
    // when the deployed roster is compatible, even if order changed in a later build.
    const pieces=team.pieces.map((p,i)=>{
      if(p.instanceId!==String(i))return p;
      const original=base.pieces.find(x=>x.unitId===p.unitId)??layout.pieces.find(x=>x.unitId===p.unitId);
      if(!original)return p;
      return {...p,instanceId:original.instanceId,...(p.alternate&&original.alternate&&{
        alternate:{...p.alternate,instanceId:original.alternate.instanceId}})};
    });
    const merged=mergePublishedBoardContent(base,layout,{pieces,conditions:team.conditions??[]});
    if(!merged || merged.pieces.length!==team.pieces.length)continue;
    const occupied=new Set([...Object.values(team.instrumentPositions??{}),...(team.flexSlots??[]).map(s=>s.position)]);
    if(merged.pieces.some(p=>occupied.has(p.position)||!season.units.some(u=>u.id===p.unitId)))continue;
    const sorted=base.pieces.map(p=>merged.pieces.find(q=>p.instanceId===q.instanceId));
    if(sorted.some(p=>!p))continue;
    const text=team.ownerNotes??team.notes;
    const sheet={...layout,pieces:sorted as Team["pieces"],conditions:merged.conditions??[],
      notes:layout.notes===base.notes||text!==base.notes&&text!==layout.notes?text:layout.notes};
    const sample=change.sample?.build===patch.build?change.sample:undefined;
    const opening=Object.values(story.changes).find(([,v])=>blocks.find(b=>b.type==="text")?.text===v)?.[1];
    section=applySheet(section,team,base,sheet,season,version,change.changed,
      {opening,stats:sample&&sampleLabel(sample),summary:sample&&sampleLabel(sample,true)});
  }
  return section;
}
