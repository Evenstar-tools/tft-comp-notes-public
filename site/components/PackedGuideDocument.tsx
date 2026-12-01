"use client";

import { useMemo, type ComponentProps } from "react";
import { unpackPublicPagePayload } from "@/lib/public-page-payload";
import { DocumentView } from "./DocumentView";

export type GuideDocumentPayload = ComponentProps<typeof DocumentView>;

export function PackedGuideDocument({ payload }: { payload: string }) {
  const guide = useMemo(() => unpackPublicPagePayload<GuideDocumentPayload>(payload), [payload]);
  return <DocumentView {...guide} gameData={guide.section.gameData ?? guide.gameData} />;
}
