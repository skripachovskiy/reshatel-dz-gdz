CREATE TABLE `devices` (
	`uid` integer NOT NULL,
	`device` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `device_idx` ON `devices` (`uid`,`device`);--> statement-breakpoint
CREATE TABLE `exercises` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`subject` text NOT NULL,
	`title` text NOT NULL,
	`authors` text NOT NULL,
	`num` text NOT NULL,
	`task` text NOT NULL,
	`solutionText` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `feed` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uid` integer NOT NULL,
	`digest` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`task` text NOT NULL,
	`answer` text NOT NULL,
	`created` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `owner_task` ON `feed` (`uid`,`digest`);--> statement-breakpoint
CREATE TABLE `feedback` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uid` integer NOT NULL,
	`message` text NOT NULL,
	`reply` text DEFAULT '' NOT NULL,
	`created` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `invites` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`key_code` text NOT NULL,
	`note` text NOT NULL,
	`hwid` text NOT NULL,
	`used_by_login` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `invites_key_code_unique` ON `invites` (`key_code`);--> statement-breakpoint
CREATE UNIQUE INDEX `invites_used_by_login_unique` ON `invites` (`used_by_login`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`banner` text NOT NULL,
	`locked` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `users` (
	`uid` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`identity` text NOT NULL,
	`login` text NOT NULL,
	`role` text NOT NULL,
	`grade` text NOT NULL,
	`banned` integer DEFAULT 0 NOT NULL,
	`hwid` text NOT NULL,
	`created_at` text NOT NULL,
	`last_seen` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_identity_unique` ON `users` (`identity`);--> statement-breakpoint
CREATE UNIQUE INDEX `users_login_unique` ON `users` (`login`);