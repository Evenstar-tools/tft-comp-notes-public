"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Pencil, SquarePen } from "lucide-react";
import { DuelTrigger } from "./DuelTrigger";
import { createId } from "@/domain/id";
import { ownerEditorPath } from "@/domain/links";
import { extractPublicGuideIdFromHref } from "@/domain/analytics";
import { trackToolAction } from "@/lib/analytics";
import { stageGuideBoardTransfer, type GuideBoardTransfer } from "./guide-board-transfer";

export function GuideEditorLink({ secondary = false, owner = false, conditions, duel, ...board }: GuideBoardTransfer & {
  duel?: boolean;
  secondary?: boolean;
  owner?: boolean;
  conditions?: boolean;
}) {
  const { target, sourceGuide, href } = board;
  const router = useRouter();
  const label = conditions ? "编辑定阵条件" : !owner ? "带入编辑器" : target ? "编辑当前公开棋盘" : "另存云端副本";
  const help = !owner ? "带入当前棋盘，点保存后才会保留"
    : target ? "在阵容编辑器编辑，可发布到当前公开棋盘" : "带入阵容编辑器，可保存为独立草稿";
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);

  function openEditor() {
    try {
      const id = createId();
      stageGuideBoardTransfer(id, board);
      setError("");
      if (!owner) {
        trackToolAction({
          action: "editor_import_guide",
          guideId: sourceGuide?.sectionId ?? extractPublicGuideIdFromHref(href),
          surface: "guide",
        });
      }
      const params = new URLSearchParams({ guideBoard: id });
      if (conditions) params.set("conditions", "1");
      if (duel) params.set("duel", "1");
      router.push((owner ? ownerEditorPath : "/editor") + "?" + params);
    } catch {
      setError("无法带入棋盘，请重新打开攻略后再试。");
    }
  }

  if (duel) return <>
    <DuelTrigger onClick={openEditor} disabled={!ready} />
    {error && <span className="guide-editor-error" role="alert">{error}</span>}
  </>;
  if (conditions) return <>
    <button className="owner-page-pencil" type="button" onClick={openEditor} disabled={!ready} aria-label={label} title={label}>
      <Pencil size={15} aria-hidden />
    </button>
    {error && <span className="guide-editor-error" role="alert">{error}</span>}
  </>;
  return <div className="guide-editor-action">
    <button type="button" className={secondary ? "guide-zoom-trigger" : "guide-zoom-trigger guide-editor-link"} onClick={openEditor} disabled={!ready}
      aria-label={label} title={help}>
      <SquarePen size={16} aria-hidden /><span>{owner && target ? "编辑棋盘" : label}</span>
    </button>
    {error && <span className="guide-editor-error" role="alert">{error}</span>}
  </div>;
}
