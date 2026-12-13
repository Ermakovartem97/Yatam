ALTER TABLE studios ADD COLUMN ai_hourly INTEGER NOT NULL DEFAULT 30;
--> statement-breakpoint
ALTER TABLE studios ADD COLUMN ai_auto INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE studio_agents ADD COLUMN hourly INTEGER NOT NULL DEFAULT 30;
--> statement-breakpoint
CREATE TABLE ai_runs (
  id TEXT PRIMARY KEY, studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  payer TEXT NOT NULL, agent TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
  scheduled INTEGER NOT NULL, started INTEGER NOT NULL, duration INTEGER, tokens INTEGER,
  outcome TEXT NOT NULL DEFAULT 'pending'
);
--> statement-breakpoint
CREATE INDEX ai_budget ON ai_runs(studio_id,payer,started);
--> statement-breakpoint
CREATE TRIGGER forget_member_jobs AFTER DELETE ON studio_members
BEGIN
  DELETE FROM studio_connect WHERE studio_id=OLD.studio_id AND email=OLD.email AND state IN ('pending','claimed');
END;
