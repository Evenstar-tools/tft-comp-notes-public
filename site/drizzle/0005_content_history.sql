CREATE TABLE `owner_content_revisions` (
	`id` text PRIMARY KEY NOT NULL,
	`scope` text NOT NULL,
	`target` text NOT NULL,
	`draft_key` text NOT NULL,
	`revision` integer NOT NULL,
	`kind` text NOT NULL,
	`body` text NOT NULL,
	`author_id` text NOT NULL,
	`author_name` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `owner_content_revisions_target` ON `owner_content_revisions` (`scope`,`target`,`draft_key`,`created_at`);--> statement-breakpoint
CREATE TABLE `snapshot_meta` (
	`id` text PRIMARY KEY NOT NULL,
	`created_by` text NOT NULL,
	`created_by_name` text NOT NULL,
	`note` text,
	`parent_id` text
);
