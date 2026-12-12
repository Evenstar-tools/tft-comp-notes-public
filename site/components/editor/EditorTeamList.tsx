import { GameIconImage } from "../GameIconImage";
import { useState, type RefObject } from "react";
import { findLibraryStage } from "@/domain/team-library-search";
import type { Team } from "@/domain/types";
import type { EditorBoard } from "./useEditorBoard";
import { Check, CopyPlus, Library } from "lucide-react";
import { draftCategoryLabel } from "@/domain/source-category-display";
import { unitMap } from "@/data";
import { readTeamStage, stageLabels } from "@/domain/team-stages";
import { emptyTeam, usedPopulation } from "@/domain/team";
import { independentDraft } from "@/domain/roster-import";
import { Popover } from "../Popover";
import { downloadBlob } from "../export-team";
import { exportPlayerTeams, readPlayerTeams } from "../player-team-storage";
import type { EditorState } from "./useEditorState";
import type { EditorWorkspace } from "./useEditorWorkspace";
import type { EditorPersistence } from "./useEditorPersistence";

export function EditorTeamList({
  ownerMode, state, workspace, persistence, backupInput, selectStage,
}: {
  ownerMode: boolean;
  selectStage: EditorBoard["selectStage"];
  state: Pick<EditorState, "draftRef" | "team">;
  workspace: Pick<EditorWorkspace, "setCommandsOpen">;
  persistence: Pick<EditorPersistence, "restore" | "listDrafts" | "discardDraft" | "recentDrafts" | "recoverDraft" | "busy" | "saved" | "localTeams" | "legacyDraft" | "setLocalTeams" | "open" | "run" | "notify">;
  backupInput: RefObject<HTMLInputElement | null>;
}) {
  const [query, setQuery] = useState("");
  const { draftRef, team } = state;
  const { setCommandsOpen } = workspace;
  const { restore, listDrafts, recentDrafts, recoverDraft, discardDraft, busy, saved, localTeams, legacyDraft, setLocalTeams, open, run, notify } = persistence;
  return (
          <Popover label={ownerMode ? "阵容库" : "我的阵容"} icon={<Library size={15} aria-hidden />}
            onOpen={() => {
              setQuery("");
              listDrafts();
              if (!ownerMode) return;
              try { setLocalTeams(readPlayerTeams()); }
              catch (error) { notify({ kind: "error", text: error instanceof Error ? error.message : "暂时无法读取本机阵容。" }); }
            }}>
            {(close) => {
              const filtering = !!query.trim();
              const match = (entry: Team) => findLibraryStage(entry, query, unitMap);
              const drafts = recentDrafts.filter(draft => match(draft.team));
              const local = localTeams.filter(match);
              const legacy = legacyDraft && match(legacyDraft) ? legacyDraft : undefined;
              const results = saved?.flatMap(entry => {
                const stage = match(entry);
                return stage ? [{ entry, stage, pieces: readTeamStage(entry, stage).pieces }] : [];
              });
              return (
              <div className="menu">
                <div className="menu-actions">
                  <button
                    type="button"
                    className="btn secondary sm"
                    onClick={() => {
                      close();
                      const current = draftRef.current;
                      open(
                        {
                          ...independentDraft(current, emptyTeam()),
                          webTitle: current.webTitle,
                          name: current.name.slice(0, 75) + " · 变种",
                        },
                          "已复制为变种，保存后成为新阵容",
                      );
                    }}
                  >
                    <CopyPlus size={14} aria-hidden />
                    复制为变种
                  </button>
                </div>
                {!ownerMode && <div className="menu-actions">
                  <button type="button" className="btn secondary sm" disabled={!!busy || !saved?.length}
                    onClick={() => void run("export", async () => {
                      downloadBlob(new Blob([exportPlayerTeams()], { type: "application/json" }), "云顶阵容备份.json");
                      close();
                      setCommandsOpen(false);
                      notify({ kind: "ok", text: "已导出此浏览器保存的阵容。" });
                    })}>
                    导出备份
                  </button>
                  <button type="button" className="btn secondary sm" disabled={!!busy}
                    onClick={() => {
                      backupInput.current?.click();
                      close();
                      setCommandsOpen(false);
                    }}>
                    导入备份
                  </button>
                </div>}
                <input className="team-library-search" type="search" aria-label="搜索阵容库"
                  value={query} placeholder="阵容名、英雄或人口，如 寒冰 8人口"
                  onChange={event => setQuery(event.target.value)} />
                {!!drafts.length && <details className="editor-local-teams" open={filtering || undefined}>
                  <summary>最近草稿 {drafts.length}</summary>
                  <ul className="menu-list editor-recent-drafts">{drafts.map(draft => <li key={draft.key}>
                    <button type="button" disabled={!!busy || !!restore} onClick={() => {
                      close(); setCommandsOpen(false); recoverDraft(draft);
                    }}>
                      <span className="menu-text"><strong>{draft.team.name}</strong>
                        <small>{stageLabels[draft.stage]} · {new Date(draft.at).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}</small>
                      </span>
                    </button>
                    <button type="button" className="btn ghost sm" disabled={!!busy} aria-label={"移除草稿 " + draft.team.name}
                      onClick={() => { if (window.confirm("移除这份未保存的草稿？")) discardDraft(draft); }}>移除</button>
                  </li>)}</ul>
                </details>}
                {ownerMode && (local.length > 0 || legacy) && <details className="editor-local-teams" open={filtering || undefined}>
                  <summary>本机阵容 {local.length + (legacy ? 1 : 0)}</summary>
                  <ul className="menu-list">
                    {legacy && <li><button type="button" onClick={() => {
                      close();
                      open({ ...independentDraft(legacy, emptyTeam()), webTitle: legacy.webTitle }, "已打开旧版备份副本");
                    }}>旧版备份 · {legacy.name}</button></li>}
                    {local.map(entry => <li key={entry.id}><button type="button" onClick={() => {
                      close();
                      open({ ...independentDraft(entry, emptyTeam()), webTitle: entry.webTitle }, "已带入本机阵容，点「保存到云端」转存");
                    }}>{entry.name}</button></li>)}
                  </ul>
                </details>}
                <p className="menu-label">{ownerMode ? "云端阵容" : "此浏览器的阵容"} {results ? results.length : "…"}</p>
                {saved === null ? (
                  <p className="menu-empty">正在读取…</p>
                ) : results?.length ? (
                  <ul className="menu-list">
                    {results.map(({ entry, stage, pieces }) => (
                      <li key={entry.id}>
                        <button
                          type="button"
                          className={entry.id === team.id ? "is-current" : undefined}
                          onClick={() => {
                            close();
                            const active = entry.id === team.id || open(entry, `已打开「${entry.name}」`);
                            if (filtering && active) selectStage(stage);
                          }}
                        >
                          <span className="menu-avatars">
                            {pieces.slice(0, 4).map((p) => {
                              const unit = unitMap.get(p.unitId);
                              return unit && (
                                <GameIconImage key={p.instanceId} src={unit.image} alt="" width={20} height={20} decoding="async" />
                              );
                            })}
                          </span>
                          <span className="menu-text">
                            <strong>{entry.name}</strong>
                            <small>
                              {filtering && stageLabels[stage] + " · "}{draftCategoryLabel(entry.category)} · {usedPopulation(pieces)} 人口
                            </small>
                          </span>
                          {entry.id === team.id && <Check size={14} aria-label="当前" />}
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="menu-empty">{filtering ? "没有匹配的已存阵容" : "还没有保存过阵容。"}</p>
                )}
              </div>
              );
            }}
          </Popover>
  );
}
