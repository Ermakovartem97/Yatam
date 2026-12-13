ALTER TABLE studio_connect ADD COLUMN created_at INTEGER;
--> statement-breakpoint
ALTER TABLE studio_connect ADD COLUMN started_at INTEGER;
--> statement-breakpoint
ALTER TABLE studio_connect ADD COLUMN finished_at INTEGER;
--> statement-breakpoint
-- Retain only outcome metadata after the live job is cleared.
CREATE TABLE connect_history (
  id TEXT PRIMARY KEY,
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  label TEXT,
  state TEXT NOT NULL,
  created_at INTEGER,
  started_at INTEGER,
  ended_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX connect_recent ON connect_history(studio_id,user_id,task_id,ended_at DESC);
--> statement-breakpoint
CREATE INDEX connect_retention ON connect_history(ended_at);
--> statement-breakpoint
CREATE TRIGGER connect_archive_job AFTER DELETE ON studio_connect
WHEN EXISTS(SELECT 1 FROM studios WHERE id=OLD.studio_id)
BEGIN
  INSERT INTO connect_history VALUES (
    OLD.id,OLD.studio_id,OLD.user_id,OLD.task_id,OLD.label,
    CASE WHEN OLD.state='claimed' THEN 'unknown'
      WHEN OLD.state='pending' THEN CASE WHEN OLD.expires_at<=unixepoch('now')*1000 THEN 'expired' ELSE 'cancelled' END
      ELSE OLD.state END,
    OLD.created_at,OLD.started_at,COALESCE(OLD.finished_at,min(OLD.expires_at,unixepoch('now')*1000)));
  DELETE FROM connect_history WHERE studio_id=OLD.studio_id AND user_id=OLD.user_id AND task_id=OLD.task_id
    AND id NOT IN (SELECT id FROM connect_history WHERE studio_id=OLD.studio_id AND user_id=OLD.user_id AND task_id=OLD.task_id
      ORDER BY ended_at DESC,rowid DESC LIMIT 20);
END;
