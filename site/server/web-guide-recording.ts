import { sectionTeams } from "../domain/document-flow.ts";
import type { Section } from "../domain/document.ts";
import type { Team } from "../domain/types.ts";

export type WebGuidePublicationEvent = { slug: string; at: number; teamIds: string[] };

type GuideRecording = { recordedAt?: string; teams: Map<string, string> };

export const webGuidePublicationEventJson = `json_object(
  'slug', entry.target, 'at', entry.created_at,
  'teamIds', json((SELECT json_group_array(json_extract(board.value, '$.team.id'))
    FROM json_each(entry.body, '$.boards') AS board))
)`;

function earlier(first?: string, second?: string) {
  if (!first || (second && Date.parse(second) < Date.parse(first))) return second;
  return first;
}

export function webGuideRecording(events: WebGuidePublicationEvent[]) {
  const byGuide = new Map<string, GuideRecording>();
  for (const { slug, at, teamIds } of events) {
    const date = new Date(at);
    if (!Number.isFinite(date.getTime())) continue;
    const recordedAt = date.toISOString();
    const guide: GuideRecording = byGuide.get(slug) ?? { teams: new Map() };
    guide.recordedAt = earlier(guide.recordedAt, recordedAt);
    for (const teamId of teamIds) {
      if (teamId) guide.teams.set(teamId, earlier(guide.teams.get(teamId), recordedAt)!);
    }
    byGuide.set(slug, guide);
  }
  return byGuide;
}

// An update keeps the original public dates and only marks boards just added.
export function withWebGuideRecording(
  section: Section,
  history: GuideRecording | undefined,
  previous?: Section,
  publish?: { at: string; first: boolean },
): Section {
  const prior = new Map<string, Team>(previous ? sectionTeams(previous).map(team => [team.id, team]) : []);
  const recordedAt = earlier(earlier(section.recordedAt, previous?.recordedAt),
    history?.recordedAt ?? (publish?.first ? publish.at : undefined));
  function recordTeam(team: Team) {
    const newlyPublished = publish && (publish.first || (previous && !prior.has(team.id)));
    const recordedAt = earlier(earlier(team.recordedAt, prior.get(team.id)?.recordedAt),
      history?.teams.get(team.id) ?? (newlyPublished ? publish.at : undefined));
    return recordedAt && recordedAt !== team.recordedAt ? { ...team, recordedAt } : team;
  }
  return {
    ...section,
    ...(recordedAt && { recordedAt }),
    ...(section.team && { team: recordTeam(section.team) }),
    ...(section.teams && { teams: section.teams.map(recordTeam) }),
  };
}
