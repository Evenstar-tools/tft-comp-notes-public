-- Runtime DDL (server/runtime-db.ts) may create these first on a cold start,
-- so every statement is IF NOT EXISTS.
CREATE TABLE IF NOT EXISTS `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`at` integer NOT NULL,
	`actor_id` text NOT NULL,
	`actor_name` text NOT NULL,
	`action` text NOT NULL,
	`target` text NOT NULL,
	`summary` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `audit_log_at` ON `audit_log` (`at`);--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `invitations` (
	`id` text PRIMARY KEY NOT NULL,
	`role` text NOT NULL,
	`user_id` text,
	`note` text,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_by` text,
	`used_at` integer,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `memberships` (
	`user_id` text NOT NULL,
	`game` text DEFAULT '*' NOT NULL,
	`role` text NOT NULL,
	`granted_by` text NOT NULL,
	`granted_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `game`)
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS `password_credentials` (
	`user_id` text PRIMARY KEY NOT NULL,
	`login_name` text NOT NULL,
	`password_hash` text NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS `password_credentials_login_name` ON `password_credentials` (`login_name`);