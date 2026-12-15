-- Leave earlier revisions untouched. Keep the purge trigger for deleted studios.
DROP TRIGGER IF EXISTS studio_save_previous;
--> statement-breakpoint
DROP TRIGGER IF EXISTS studio_keep_discussion;
--> statement-breakpoint
DROP TRIGGER IF EXISTS studio_restore_discussion;
