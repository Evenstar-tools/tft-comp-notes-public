-- Existing EdgeOne databases already have owner_content and
-- owner_recommendation_history (created at runtime by server/runtime-db.ts),
-- so every statement is IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS `login_attempts` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`window_start` integer NOT NULL,
	`locked_until` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `owner_content` (
	`scope` text NOT NULL,
	`target` text NOT NULL,
	`revision` integer NOT NULL,
	`published_revision` integer NOT NULL,
	`published` text NOT NULL,
	`drafts` text NOT NULL,
	PRIMARY KEY(`scope`, `target`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `owner_recommendation_history` (
	`scope` text NOT NULL,
	`build` integer NOT NULL,
	`body` text NOT NULL,
	PRIMARY KEY(`scope`, `build`)
);
