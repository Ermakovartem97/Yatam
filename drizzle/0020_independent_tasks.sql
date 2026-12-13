ALTER TABLE studio_workspaces ADD COLUMN row_mode INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE studio_workspaces ADD COLUMN task_counter INTEGER;
--> statement-breakpoint
CREATE INDEX task_order ON studio_tasks(studio_id,position);
--> statement-breakpoint
-- Existing documents stay intact. While row_mode is set, task rows are authoritative.
CREATE VIEW workspace_current AS
SELECT studio_id,revision,change_info,CASE WHEN row_mode=0 THEN payload ELSE
  json_set(CASE WHEN task_counter IS NULL THEN payload ELSE json_set(payload,'$.nextTaskNumber',task_counter) END,
    '$.tasks',json((SELECT json_group_array(json(item)) FROM
      (SELECT t.payload AS item FROM studio_tasks t WHERE t.studio_id=w.studio_id ORDER BY position)))) END AS payload
FROM studio_workspaces w;
--> statement-breakpoint
DROP TRIGGER studio_save_previous;
--> statement-breakpoint
CREATE TRIGGER studio_save_previous BEFORE UPDATE OF revision ON studio_workspaces
BEGIN
  -- Keep the state before the first change of each active UTC day.
  INSERT INTO studio_history VALUES (OLD.studio_id, OLD.revision, (SELECT payload FROM workspace_current WHERE studio_id=OLD.studio_id), OLD.change_info,
    CASE WHEN NOT EXISTS (SELECT 1 FROM studio_history WHERE studio_id=OLD.studio_id AND backup_day=date('now'))
      THEN date('now') END);
  DELETE FROM studio_history WHERE studio_id=OLD.studio_id AND revision < NEW.revision-20
    AND revision NOT IN (SELECT revision FROM studio_history
      WHERE studio_id=OLD.studio_id AND backup_day IS NOT NULL ORDER BY revision DESC LIMIT 7);
  DELETE FROM studio_removed_comments WHERE studio_id=OLD.studio_id AND removed_at <
    (SELECT min(revision) FROM studio_history WHERE studio_id=OLD.studio_id);
END;
--> statement-breakpoint
DROP TRIGGER task_rows_sync;
--> statement-breakpoint
CREATE TRIGGER task_rows_sync AFTER UPDATE OF payload ON studio_workspaces
WHEN json_extract(NEW.change_info,'$.taskWrite') IS NULL AND (OLD.row_mode=1 OR
  json_extract(NEW.payload,'$.tasks') IS NOT json_extract(OLD.payload,'$.tasks')
  OR json_extract(NEW.change_info,'$.restored') IS NOT NULL)
BEGIN
  DELETE FROM studio_tasks WHERE studio_id=NEW.studio_id AND task_id NOT IN
    (SELECT task_id FROM workspace_task_rows WHERE studio_id=NEW.studio_id);
  INSERT INTO studio_tasks(studio_id,task_id,position,revision,payload)
    SELECT * FROM workspace_task_rows WHERE studio_id=NEW.studio_id
    ON CONFLICT(studio_id,task_id) DO UPDATE SET
      position=excluded.position, payload=excluded.payload, change_info=NULL,
      revision=CASE WHEN studio_tasks.payload<>excluded.payload OR json_extract(NEW.change_info,'$.restored') IS NOT NULL
        THEN NEW.revision ELSE studio_tasks.revision END
    WHERE studio_tasks.position<>excluded.position OR studio_tasks.payload<>excluded.payload
      OR json_extract(NEW.change_info,'$.restored') IS NOT NULL;
END;
--> statement-breakpoint
DROP TRIGGER studio_task_comments_remove_deleted_tasks;
--> statement-breakpoint
CREATE TRIGGER studio_task_comments_remove_deleted_tasks AFTER UPDATE OF payload ON studio_workspaces
WHEN OLD.row_mode=1 OR json_extract(OLD.payload, '$.tasks') IS NOT json_extract(NEW.payload, '$.tasks')
BEGIN
  DELETE FROM studio_task_comments WHERE studio_id = NEW.studio_id
    AND task_id NOT IN (SELECT json_extract(task.value,'$.id') FROM json_each(NEW.payload,'$.tasks') task
      WHERE task.type='object' AND json_extract(task.value,'$.id') IS NOT NULL);
END;
--> statement-breakpoint
CREATE TRIGGER reject_stale_checkpoint BEFORE UPDATE OF payload ON studio_workspaces
WHEN NEW.row_mode=1
BEGIN
  SELECT RAISE(ABORT,'Full writes must reset row mode');
END;
--> statement-breakpoint
CREATE TRIGGER cancel_removed_task AFTER DELETE ON studio_tasks
BEGIN
  DELETE FROM studio_connect WHERE studio_id=OLD.studio_id AND task_id=OLD.task_id;
END;
