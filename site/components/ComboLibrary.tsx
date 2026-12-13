"use client";

import { useSearchParams } from "next/navigation";
import { useMemo } from "react";
import { parseSmeechParams, type SmeechGuideBoard } from "@/domain/smeech-solver";
import { unpackPublicPagePayload } from "@/lib/public-page-payload";
import { SmeechPlanner } from "./SmeechPlanner";

export function ComboLibrary({ packedGuides }: { packedGuides: string }) {
  const params = useSearchParams();
  const guides = useMemo(() => unpackPublicPagePayload<SmeechGuideBoard[]>(packedGuides), [packedGuides]);
  return <SmeechPlanner initial={parseSmeechParams(params)} guides={guides} />;
}
