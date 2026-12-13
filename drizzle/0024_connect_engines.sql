ALTER TABLE connect_devices ADD COLUMN opencode INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE studio_connect ADD COLUMN engine TEXT NOT NULL DEFAULT 'codex' CHECK(engine IN ('codex','opencode'));
