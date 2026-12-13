-- Additive migration. Never rewrite the source, including archived or ambiguous boards.
CREATE TABLE studio_tasks (
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  task_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  payload TEXT NOT NULL,
  change_info TEXT,
  PRIMARY KEY (studio_id,task_id)
);
--> statement-breakpoint
CREATE VIEW workspace_task_rows AS
SELECT w.studio_id, json_extract(CASE WHEN t.type='object' THEN t.value END,'$.id') AS task_id,
  t.key AS position, w.revision, t.value AS payload
FROM studio_workspaces w, json_each(w.payload,'$.tasks') t
WHERE json_type(w.payload,'$.tasks')='array'
  AND json_type(CASE WHEN t.type='object' THEN t.value END,'$.id')='text'
  AND length(json_extract(CASE WHEN t.type='object' THEN t.value END,'$.id')) BETWEEN 1 AND 180
GROUP BY w.studio_id, task_id HAVING count(*)=1;
--> statement-breakpoint
INSERT INTO studio_tasks(studio_id,task_id,position,revision,payload)
  SELECT * FROM workspace_task_rows;
--> statement-breakpoint
CREATE TRIGGER task_rows_initial AFTER INSERT ON studio_workspaces
BEGIN
  INSERT INTO studio_tasks(studio_id,task_id,position,revision,payload)
    SELECT * FROM workspace_task_rows WHERE studio_id=NEW.studio_id;
END;
--> statement-breakpoint
CREATE TRIGGER task_rows_sync AFTER UPDATE OF payload ON studio_workspaces
WHEN json_extract(NEW.change_info,'$.taskWrite') IS NULL AND (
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
-- One row edit and the compatibility snapshot share a single SQLite statement.
CREATE TRIGGER task_rows_snapshot AFTER UPDATE OF payload ON studio_tasks
WHEN NEW.change_info IS NOT NULL
BEGIN
  UPDATE studio_workspaces SET revision=NEW.revision, change_info=NEW.change_info,
    payload=json_set(payload,'$.tasks['||NEW.position||']',json(NEW.payload))
    WHERE studio_id=NEW.studio_id AND revision=NEW.revision-1
      AND json_extract(payload,'$.tasks['||NEW.position||'].id')=NEW.task_id;
  SELECT CASE WHEN changes()<>1 THEN RAISE(ABORT,'task snapshot mismatch') END;
END;
--> statement-breakpoint
CREATE TRIGGER task_rows_clear AFTER DELETE ON studio_workspaces
BEGIN
  DELETE FROM studio_tasks WHERE studio_id=OLD.studio_id;
END;
