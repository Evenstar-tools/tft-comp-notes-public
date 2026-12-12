import { useEffect, useMemo, useRef, useState } from "react";
import { season } from "@/data";
import { emptyTeam, teamFromCombo } from "@/domain/team";
import { comboPlanFor } from "@/domain/smeech-solver";
import { independentDraft } from "@/domain/roster-import";
import type { Team } from "@/domain/types";
import { request } from "../api";
import { readGuideBoardTransfer, type GuideBoardSource } from "../guide-board-transfer";

export function useEditorSource(params: Pick<URLSearchParams, "get">, ownerMode: boolean) {
  const copyId = params.get("copy");
  const publicationId = params.get("publication");
  const sectionId = params.get("section");
  const copyQuery = ownerMode && copyId && publicationId && sectionId ? new URLSearchParams({ copy: copyId, publication: publicationId, section: sectionId }).toString() : "";
  const [sourceCopy, setSourceCopy] = useState<{ query: string; team: Team } | null>(null);
  const [copyError, setCopyError] = useState("");
  const [retryCopy, setRetryCopy] = useState(0);
  useEffect(() => {
    if (!copyQuery) return;
    let cancelled = false;
    setCopyError("");
    request<{ team: Team }>("/api/teams?" + copyQuery).then(({ team }) => {
      if (!cancelled) setSourceCopy({ query: copyQuery, team: {
        ...independentDraft(team, emptyTeam()), webTitle: team.webTitle,
        name: team.name.slice(0, 75) + " · 副本",
      } });
    }).catch(error => { if (!cancelled) setCopyError(error.message); });
    return () => { cancelled = true; };
  }, [copyQuery, retryCopy]);
  const incomingCombo = params.get("combo");
  const from = params.get("from");
  const plan = params.get("plan");
  const comboDraft = useMemo(() => {
    const team = incomingCombo ? teamFromCombo(incomingCombo, season.units, season.traits) : null;
    if (!team || !from && !plan || team.pieces.length === 8) return team;
    const comboPlan = comboPlanFor(team, from);
    if (plan && (plan !== "1" || !comboPlan)) return null;
    return comboPlan ? { ...team, comboPlan } : team;
  }, [incomingCombo, from, plan]);
  const guideBoardId = params.get("guideBoard");
  const openImportedConditions = params.get("conditions") === "1";
  const [guideTransfer, setGuideTransfer] = useState<{
    id: string;
    source: ReturnType<typeof readGuideBoardTransfer>;
  }>();
  useEffect(() => {
    if (!guideBoardId) return;
    setGuideTransfer({ id: guideBoardId, source: readGuideBoardTransfer(guideBoardId) });
  }, [guideBoardId]);
  const pendingGuide = guideBoardId && guideTransfer?.id === guideBoardId ? guideTransfer : undefined;
  const importKey = guideBoardId || copyQuery || (incomingCombo && JSON.stringify([incomingCombo, from, plan]));
  const incomingDraft = guideBoardId ? pendingGuide?.source?.team : copyQuery ? (sourceCopy?.query === copyQuery ? sourceCopy.team : null) : comboDraft;
  const handledImport = useRef<string | null>(null);
  const [comboOrigin, setComboOrigin] = useState("");
  const [sourceOpen, setSourceOpen] = useState(false);
  const [guideBoardSource, setGuideBoardSource] = useState<GuideBoardSource | null>(null);
  const guideTarget = ownerMode ? guideBoardSource?.target : undefined;

  return {
    copyId, sectionId, copyQuery, copyError, setRetryCopy, guideBoardId, openImportedConditions, pendingGuide,
    importKey, incomingDraft, handledImport, comboOrigin, setComboOrigin, sourceOpen, setSourceOpen,
    guideBoardSource, setGuideBoardSource, guideTarget,
  };
}

export type EditorSource = ReturnType<typeof useEditorSource>;
