import type { Publication, Section } from "./document";
import type { PublishedBoardOverride } from "./published-board-layout";

export type RepositoryBoardRevision = {
  kind: "repository-board-revision";
  id: string;
  previousId: string;
  publishedAt: string;
  boardOverrides: PublishedBoardOverride[];
  // Guides written on the site. They sit on top of the repository bundle until
  // the release thread adds them to the repository; a repository section with
  // the same id then takes over.
  webGuides?: Section[];
};

export type PublicationRecord = Publication | RepositoryBoardRevision;

export function isRepositoryBoardRevision(record: PublicationRecord): record is RepositoryBoardRevision {
  return "kind" in record && record.kind === "repository-board-revision";
}

export function publicationWithBoardRevision(base: Publication, { id, previousId, publishedAt, boardOverrides, webGuides }: RepositoryBoardRevision): Publication {
  const added = (webGuides ?? []).filter(guide => !base.sections.some(section => section.id === guide.id));
  return {
    ...base, id, previousId, publishedAt: publishedAt > base.publishedAt ? publishedAt : base.publishedAt, boardOverrides,
    ...(added.length && { sections: [...base.sections, ...added.map(guide => structuredClone(guide))] }),
    ...(webGuides?.length && { webGuides }),
  };
}

// Revisions after this one keep the web guides that are already live.
export function revisionWebGuides(publication: Publication) {
  return publication.webGuides?.length ? { webGuides: publication.webGuides } : {};
}
