import { ArrowUpRight, FileText, LoaderCircle, RefreshCw, Send, ChevronDown } from "lucide-react";
import { sourceSectionTitle } from "@/domain/source-category-display";
import { feishuSection, manageLink } from "@/domain/links";
import { season } from "@/data";
import { mixedForms } from "@/domain/team";
import { Popover } from "../Popover";
import { request } from "../api";
import type { EditorState } from "./useEditorState";
import type { EditorPersistence } from "./useEditorPersistence";

export function EditorFeishuMenu({
  state, persistence,
}: {
  state: Pick<EditorState, "team" | "commit">;
  persistence: Pick<EditorPersistence,
    "busy" | "sections" | "sectionsError" | "sectionsLoading" | "writableSections" | "writeIssue" |
    "loadSections" | "run" | "save" | "setReceipt" | "notify">;
}) {
  const { team, commit } = state;
  const { busy, sections, sectionsError, sectionsLoading, writableSections, writeIssue, loadSections, run, save, setReceipt, notify } = persistence;
  return (
          <Popover
            label="飞书"
            icon={<FileText size={15} aria-hidden />}
            align="end"
            onOpen={() => void loadSections()}
          >
            {() => (
              <div className="menu feishu-menu">
                <p className="menu-label">
                  飞书章节
                  <button
                    type="button"
                    className="btn ghost icon sm"
                    aria-label="重新读取章节"
                    title="重新读取章节"
                    disabled={sectionsLoading}
                    onClick={() => void loadSections(true)}
                  >
                    <RefreshCw size={13} className={sectionsLoading ? "spin" : undefined} aria-hidden />
                  </button>
                </p>
                {sectionsError ? (
                  <p className="inline-error">{sectionsError}</p>
                ) : (
                  <span className="select-field block">
                    <select
                      aria-label="写入飞书章节"
                      value={team.sectionId ?? ""}
                      disabled={!sections}
                      onChange={(event) =>
                        commit((prev) => ({
                          ...prev,
                          sectionId: event.target.value || undefined,
                        }))
                      }
                    >
                      <option value="">
                        {sections ? "选择章节" : "正在读取…"}
                      </option>
                      {writableSections.map((section) => (
                        <option key={section.id} value={section.id}>
                          {section.level !== 2 && "原章节 · "}{sourceSectionTitle(section)}
                        </option>
                      ))}
                    </select>
                    <ChevronDown size={14} aria-hidden />
                  </span>
                )}
                {sections && team.sectionId && !sections.some(entry => entry.id === team.sectionId) && <p className="inline-error">原章节已不存在。请在飞书恢复标题，或复制为变种后选择新章节。</p>}
                <p className="menu-note"><a href={feishuSection()} target="_blank" rel="noreferrer">在飞书添加二级标题</a></p>
                <button
                  type="button"
                  className="btn secondary block"
                  disabled={!!busy || !!writeIssue || mixedForms(team.pieces) || !team.sectionId || !writableSections.some((entry) => entry.id === team.sectionId)}
                  onClick={() =>
                    run("writeback", async () => {
                      const latest = await save();
                      const form = new FormData();
                      form.set("teamId", latest.id);
                      form.set("revision", String(latest.revision));
                      form.set("sectionId", latest.sectionId ?? "");
                      const {guidePoster} = await import("../guide-poster");
                      form.set("image", await guidePoster({team: latest, data: season}), "team.png");
                      const result = await request<{unchanged?: boolean}>("/api/writeback", { method: "POST", body: form });
                      setReceipt(latest);
                      notify({ kind: "ok", text: result.unchanged ? "飞书已是当前版本" : "飞书棋盘图已更新" });
                    })
                  }
                >
                  {busy === "writeback" ? (
                    <LoaderCircle size={15} className="spin" aria-hidden />
                  ) : (
                    <Send size={15} aria-hidden />
                  )}
                  保存并更新飞书
                </button>
                <p className="menu-note">
                  {writeIssue}
                  <a href={manageLink(team.sectionId)}>
                    发布管理
                    <ArrowUpRight size={12} aria-hidden />
                  </a>
                </p>
              </div>
            )}
          </Popover>
  );
}
