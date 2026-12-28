import type { ReactNode } from "react";
import type { AnnouncementFields } from "@/domain/owner-content";

export type AnnouncementPanel = "announcementTitle" | "highlights" | "environment" | "lineup";
export type UpdateAnnouncementProps = {
  fields: AnnouncementFields;
  edit?: (panel: AnnouncementPanel) => ReactNode;
  tools?: ReactNode;
  chapter?: ReactNode;
  source?: ReactNode;
  lobby?: ReactNode;
  changes?: ReactNode;
  observationStats?: ReactNode;
  impact?: ReactNode;
  lineups: { id: string; title: string; heading: ReactNode }[];
  samples?: ReactNode;
};

export function UpdateAnnouncement({
  fields, edit, tools, chapter, source, lobby, changes, observationStats, impact, lineups, samples,
}: UpdateAnnouncementProps) {
  const highlights = fields.highlights.filter(row => row.text.trim());
  const observations = fields.environment.filter(line => line.trim());
  const showObservation = observations.length > 0 || !!observationStats || !!edit;
  const showLineups = lineups.length > 0 || !!fields.lineupIntro.trim() || !!edit;
  const hasDetails = showObservation || !!impact || showLineups || !!samples;
  const sections = [
    ...(changes ? [{ anchor: "patch-changes", label: "改动明细" }] : []),
    ...(showObservation && (!edit || observations.length || observationStats) ? [{ anchor: "patch-environment", label: "环境观察" }] : []),
    ...(impact ? [{ anchor: "patch-impact", label: "改动前后" }] : []),
    ...(samples ? [{ anchor: "eight-board-samples", label: "八级棋盘实测" }] : []),
    ...(showLineups && (!edit || lineups.length || fields.lineupIntro.trim()) ? [{ anchor: "patch-recommendations", label: "阵容观察" }] : []),
  ];
  const sectionLinks = sections.length > 1 || sections.length === 1 && (changes || chapter);
  return <>
    <section id="patch-announcement" aria-label="公告与导读">
      <div className="patch-announcement-heading">
        <div className="patch-announcement-title"><h2>{fields.announcementTitle}</h2>{edit?.("announcementTitle")}</div>
        {tools}
      </div>
      {chapter}
      {(source || sectionLinks) && <div className="patch-lead-tools">
        {source}
        {sectionLinks && <nav className="patch-section-nav" aria-label="版本页章节">
          {sections.map(({ anchor, label }) => <a key={anchor} href={"#" + anchor}>{label}</a>)}
        </nav>}
      </div>}
      {(highlights.length > 0 || edit) && <>
        {edit && <div className="patch-editable-heading"><h3>更新要点</h3>{edit("highlights")}</div>}
        {highlights.length > 0 && <ul className="patch-summary">{highlights.map(({ label, text }, index) =>
          <li key={index}>{label && <><strong>{label}</strong>：</>}{text}</li>)}</ul>}
      </>}
    </section>
    {lobby}
    <div className={changes && hasDetails ? "patch-reading has-sidebar" : "patch-reading"}>
      {changes}
      {hasDetails && <div className="patch-details">
        {showObservation && <section className="patch-observation" id="patch-environment">
          <div className="patch-editable-heading"><h3>环境观察</h3>{edit?.("environment")}</div>
          {observationStats}
          {observations.map((line, index) => <p key={index}>{line}</p>)}
        </section>}
        {impact}
        {showLineups && <section className="patch-board-observation patch-recommendations" id="patch-recommendations">
          <div className="patch-editable-heading"><h3>阵容观察</h3>{edit?.("lineup")}</div>
          {fields.lineupIntro.trim() && <p className="patch-lineup-intro">{fields.lineupIntro}</p>}
          {lineups.length > 0 && <ul>{lineups.map(({ id, heading }) => <li className="patch-recommendation" key={id}>
            {heading}
            {fields.lineupNotes[id] && <p>{fields.lineupNotes[id]}</p>}
          </li>)}</ul>}
        </section>}
        {samples}
      </div>}
    </div>
  </>;
}
