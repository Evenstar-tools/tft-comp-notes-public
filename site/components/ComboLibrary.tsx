"use client";

import { ArrowUpRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { parseSmeechParams, type SmeechGuideBoard } from "@/domain/smeech-solver";
import { SmeechPlanner } from "./SmeechPlanner";

export function ComboLibrary({ guides }: { guides: readonly SmeechGuideBoard[] }) {
  const params = useSearchParams();
  return <>
    <header className="combos-heading">
      <h1>史密奇解锁</h1>
      <a href="/traits/medley">合奏组合 <ArrowUpRight size={14} aria-hidden /></a>
    </header>
    <SmeechPlanner initial={parseSmeechParams(params)} guides={guides} />
  </>;
}
