CREATE TABLE IF NOT EXISTS edits (
  scope TEXT NOT NULL, rev INTEGER NOT NULL CHECK(rev > 0),
  operation TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('draft','publish','restore','resolve')),
  source TEXT NOT NULL, layout TEXT NOT NULL, target INTEGER,
  created INTEGER NOT NULL,
  PRIMARY KEY(scope, rev), UNIQUE(scope, operation)
);
CREATE INDEX IF NOT EXISTS public_head ON edits(scope,rev DESC) WHERE action <> 'draft';
CREATE TABLE IF NOT EXISTS feed (edition TEXT PRIMARY KEY, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS authored (
  id TEXT PRIMARY KEY, edition TEXT NOT NULL, section TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL, name TEXT NOT NULL, heroes TEXT NOT NULL, category TEXT NOT NULL,
  sheet TEXT NOT NULL, created INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS authors (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, code TEXT UNIQUE,
  created INTEGER NOT NULL, revoked INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS author_name ON authors(name COLLATE NOCASE) WHERE revoked IS NULL;
CREATE TABLE IF NOT EXISTS author_sessions (
  id TEXT PRIMARY KEY, author TEXT NOT NULL, expires INTEGER NOT NULL, csrf TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS author_session_owner ON author_sessions(author);
CREATE TABLE IF NOT EXISTS author_drafts (
  author TEXT NOT NULL, edition TEXT NOT NULL, id TEXT NOT NULL,
  section TEXT NOT NULL, title TEXT NOT NULL, name TEXT NOT NULL, heroes TEXT NOT NULL, category TEXT NOT NULL,
  seed TEXT NOT NULL, sheet TEXT NOT NULL, rev INTEGER NOT NULL DEFAULT 0 CHECK(rev >= 0),
  operation TEXT, created INTEGER NOT NULL, updated INTEGER NOT NULL, submitted INTEGER,
  PRIMARY KEY(author,edition,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS author_handoff ON author_drafts(edition,id) WHERE submitted IS NOT NULL;
CREATE TABLE IF NOT EXISTS author_publications (
  edition TEXT NOT NULL, id TEXT NOT NULL, author TEXT NOT NULL,
  base INTEGER NOT NULL CHECK(base > 0), draft INTEGER NOT NULL CHECK(draft IN (0,1)),
  published INTEGER NOT NULL,
  PRIMARY KEY(edition,id)
);
CREATE TABLE IF NOT EXISTS collection (id TEXT PRIMARY KEY, edition TEXT NOT NULL, rev INTEGER NOT NULL, query TEXT NOT NULL, due INTEGER NOT NULL, attempt INTEGER NOT NULL DEFAULT 0, failed INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS collection_due ON collection(due);
CREATE TABLE IF NOT EXISTS owner_topics (
  uid TEXT PRIMARY KEY, edition TEXT NOT NULL, build TEXT NOT NULL, source TEXT NOT NULL,
  revision INTEGER NOT NULL, updated INTEGER NOT NULL, doc TEXT NOT NULL,
  board TEXT, staged INTEGER, from_revision INTEGER, public_path TEXT,
  UNIQUE(edition, build, source)
);
CREATE INDEX IF NOT EXISTS topics_by_board ON owner_topics(edition, board, staged);
CREATE TABLE IF NOT EXISTS topic_runs (
  edition TEXT NOT NULL, build TEXT NOT NULL, channel TEXT NOT NULL,
  stamp INTEGER NOT NULL, token TEXT NOT NULL, received INTEGER NOT NULL,
  PRIMARY KEY(edition,build,channel)
);
CREATE TABLE IF NOT EXISTS topic_evidence (
  uid TEXT NOT NULL REFERENCES owner_topics(uid), channel TEXT NOT NULL,
  stamp INTEGER NOT NULL, received INTEGER NOT NULL, fresh INTEGER NOT NULL,
  evidence TEXT NOT NULL, period TEXT, PRIMARY KEY(uid,channel,stamp)
);
CREATE INDEX IF NOT EXISTS evidence_by_batch ON topic_evidence(channel, stamp);
CREATE TABLE IF NOT EXISTS topic_rechecks (
  uid TEXT PRIMARY KEY REFERENCES owner_topics(uid), day TEXT NOT NULL,
  due INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, expires INTEGER NOT NULL, csrf TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS attempts (id TEXT PRIMARY KEY, window INTEGER NOT NULL, n INTEGER NOT NULL);
