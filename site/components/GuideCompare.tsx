"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import { Columns2 } from "lucide-react";
import type { Section } from "@/domain/document";
import "./guide-compare.css";

const ComparisonDialog = dynamic(() => import("./GuideCompareDialog"));
const CompareContext = createContext<((id?: string) => void) | null>(null);

export function GuideCompareScope({ sections, children }: { sections?: Section[]; children: ReactNode }) {
  const [selection, setSelection] = useState<{ id?: string }>();
  return <CompareContext.Provider value={id => setSelection({ id })}>
    {children}
    {selection && <ComparisonDialog sections={sections} start={selection.id} onClose={() => setSelection(undefined)} />}
  </CompareContext.Provider>;
}

export function GuideCompareButton({ boardId, title, detail }: { boardId?: string; title?: string; detail?: boolean }) {
  const open = useContext(CompareContext);
  if (!open) return null;
  const label = detail ? "对比当前盘" : title ? "对比" + title : "对比阵容";
  return <button className={"guide-compare-action" + (detail ? " guide-zoom-trigger" : "")} type="button"
    title={label} aria-label={label} aria-haspopup="dialog" onClick={() => open(boardId)}>
    <Columns2 size={16} aria-hidden />{!title && <span>{label}</span>}
  </button>;
}
