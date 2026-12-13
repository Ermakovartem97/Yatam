DROP TRIGGER studio_save_previous;
--> statement-breakpoint
CREATE TRIGGER studio_save_previous BEFORE UPDATE OF revision ON studio_workspaces
BEGIN
  -- Keep the state before the first change of each active UTC day.
  INSERT INTO studio_history VALUES (OLD.studio_id, OLD.revision, CASE WHEN json_extract(NEW.change_info,'$.card') IS NOT NULL AND
      EXISTS (SELECT 1 FROM studio_history WHERE studio_id=OLD.studio_id AND backup_day=date('now'))
    THEN json_array(json_extract(NEW.change_info,'$.card'),
      (SELECT position FROM studio_tasks WHERE studio_id=OLD.studio_id AND task_id=json_extract(NEW.change_info,'$.card')),
      json((SELECT payload FROM studio_tasks WHERE studio_id=OLD.studio_id AND task_id=json_extract(NEW.change_info,'$.card'))),
      COALESCE(OLD.task_counter,json_extract(OLD.payload,'$.nextTaskNumber')))
    ELSE (SELECT payload FROM workspace_current WHERE studio_id=OLD.studio_id) END, OLD.change_info,
    CASE WHEN NOT EXISTS (SELECT 1 FROM studio_history WHERE studio_id=OLD.studio_id AND backup_day=date('now'))
      THEN date('now') END);
  DELETE FROM studio_history WHERE studio_id=OLD.studio_id AND revision < NEW.revision-20
    AND revision NOT IN (SELECT revision FROM studio_history
      WHERE studio_id=OLD.studio_id AND backup_day IS NOT NULL ORDER BY revision DESC LIMIT 7);
  DELETE FROM studio_removed_comments WHERE studio_id=OLD.studio_id AND removed_at <
    (SELECT min(revision) FROM studio_history WHERE studio_id=OLD.studio_id);
END;
--> statement-breakpoint
CREATE TABLE studio_upload_parts (
  user_id TEXT NOT NULL,
  upload_id TEXT NOT NULL,
  part INTEGER NOT NULL,
  expires INTEGER NOT NULL,
  content BLOB NOT NULL,
  PRIMARY KEY(user_id,upload_id,part)
);
--> statement-breakpoint
CREATE INDEX studio_upload_expiry ON studio_upload_parts(expires);
--> statement-breakpoint
-- Older servers must never apply a task delta as a complete studio.
CREATE TRIGGER require_workspace_document BEFORE UPDATE OF payload ON studio_workspaces
WHEN json_type(NEW.payload)<>'object' OR json_type(NEW.payload,'$.tasks') IS NOT 'array'
BEGIN
  SELECT RAISE(ABORT,'Expected a complete workspace');
END;
