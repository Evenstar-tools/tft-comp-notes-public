import type { Metadata } from "next";
import { readSmeechMedleyGroup } from "@/domain/smeech-solver";
import { getMedleyFitsForCurrentPublication } from "@/server/medley-fits";
import { MedleyLibrary } from "./MedleyLibrary";
import "./medley.css";

export const metadata: Metadata = {
  title: "合奏组合",
  description: "S19 合奏搭档速查，查看适配阵容、过渡留牌和主 C 接装。",
};

export const dynamic = "force-dynamic";

export default async function MedleyPage({ searchParams }: { searchParams: Promise<{ group?: string | string[]; q?: string; mode?: string; hand?: string | string[] }> }) {
  const [{ group, q, mode, hand }, { packedFits, syncMeta }] = await Promise.all([searchParams, getMedleyFitsForCurrentPublication()]);
  return <MedleyLibrary key={typeof group === "string" ? group : undefined}
    packedFits={packedFits} syncMeta={syncMeta} initialGroup={readSmeechMedleyGroup(group)}
    initialHand={typeof hand === "string" ? hand : ""}
    initialQuery={typeof q === "string" ? q : ""} initialMode={mode === "fit" || mode === "full" ? mode : "all"} />;
}
