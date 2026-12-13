CREATE TABLE plan_decisions (
  job TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  actor TEXT NOT NULL,
  executor TEXT NOT NULL,
  agent_revision INTEGER,
  decision TEXT NOT NULL,
  task_revision INTEGER,
  fields TEXT NOT NULL,
  steps INTEGER NOT NULL,
  decided_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX plan_timeline ON plan_decisions(studio_id,task_id,decided_at DESC);
--> statement-breakpoint
CREATE TRIGGER forget_plan_decisions AFTER DELETE ON studios
BEGIN
  DELETE FROM plan_decisions WHERE studio_id=OLD.id;
END;
