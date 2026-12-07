"use client";

import { ArrowUpRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { parseSmeechParams, type SmeechGuideBoard } from "@/domain/smeech-solver";
import { unpackPublicPagePayload } from "@/lib/public-page-payload";
import { SmeechPlanner } from "./SmeechPlanner";

export function ComboLibrary({ packedGuides }: { packedGuides: string }) {
  const params = useSearchParams();
  const guides = useMemo(() => unpackPublicPagePayload<SmeechGuideBoard[]>(packedGuides), [packedGuides]);
  return <>
    <header className="combos-heading">
      <h1>史密奇解锁</h1>
      <a href="/traits/medley">合奏组合 <ArrowUpRight size={14} aria-hidden /></a>
    </header>
    <SmeechPlanner initial={parseSmeechParams(params)} guides={guides} />
  </>;
}
