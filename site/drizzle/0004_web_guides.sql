-- Runtime DDL (server/runtime-db.ts) may create this first on a cold start.
CREATE TABLE IF NOT EXISTS `web_guides` (
	`slug` text PRIMARY KEY NOT NULL,
	`body` text NOT NULL,
	`revision` integer NOT NULL,
	`updated_by` text NOT NULL,
	`updated_at` integer NOT NULL,
	`published_revision` integer
);
