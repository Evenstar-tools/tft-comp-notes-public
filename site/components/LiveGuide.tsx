"use client";
import { useEffect, useState } from "react";
import { season } from "@/data";
import { createdSections, useGuideReleases } from "@/hooks/use-guide-releases";
import { DocumentView } from "./DocumentView";

// One static shell for signed-off new guides. Never resolve a missing id to another board.
export function LiveGuide() {
  const feed=useGuideReleases();
  const [url,setURL]=useState<URL>();
  useEffect(()=>setURL(new URL(location.href)),[]);
  const section=url&&createdSections(feed).find(s=>"/guides/"+s.id===url.pathname);
  const team=url?.searchParams.get("team");
  return <div className="reading-page guide-detail-page">
    {section&&(!team||team===section.primaryTeamId)?
      <DocumentView section={section} gameData={season} initialTeam={section.primaryTeamId} publicationId="live"/> :
      <main style={{padding:"40px 6%"}}><p role="status">{!url||!feed.loaded?"正在读取攻略…":feed.failed?"读取失败，请刷新重试。":"这篇攻略尚未发布或链接有误。"}</p>
        <a href="/?sort=category">返回全部攻略</a></main>}
  </div>;
}
