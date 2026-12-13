-- Keep legacy documents untouched. A complete write starts a new record baseline.
CREATE TABLE studio_records (
  studio_id TEXT NOT NULL REFERENCES studio_workspaces(studio_id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  record_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  revision INTEGER NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (studio_id,kind,record_id)
);
--> statement-breakpoint
CREATE INDEX record_order ON studio_records(studio_id,kind,position);
--> statement-breakpoint
CREATE TABLE studio_record_state (
  studio_id TEXT PRIMARY KEY REFERENCES studio_workspaces(studio_id) ON DELETE CASCADE,
  baseline INTEGER NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE VIEW rebuilt_modules AS
SELECT w.studio_id,json_set(w.payload,
  '$.projects',json((SELECT json_group_array(json(item)) FROM
    (SELECT record_id,payload AS item FROM studio_records WHERE studio_id=w.studio_id AND kind='projects' ORDER BY position))),
  '$.services',json((SELECT json_group_array(json(item)) FROM
    (SELECT record_id,payload AS item FROM studio_records WHERE studio_id=w.studio_id AND kind='services' ORDER BY position))),
  '$.ideas',json((SELECT json_group_array(json(item)) FROM
    (SELECT record_id,payload AS item FROM studio_records WHERE studio_id=w.studio_id AND kind='ideas' ORDER BY position))),
  '$.transactions',json((SELECT json_group_array(json(item)) FROM
    (SELECT record_id,payload AS item FROM studio_records WHERE studio_id=w.studio_id AND kind='transactions' ORDER BY position))),
  '$.models',json((SELECT json_group_object(record_id,json(item)) FROM
    (SELECT record_id,payload AS item FROM studio_records WHERE studio_id=w.studio_id AND kind='models' ORDER BY position)))) AS payload
FROM studio_workspaces w;
--> statement-breakpoint
-- Only a lossless round trip enables row reads. Ambiguous IDs keep the document path.
CREATE TRIGGER index_modules AFTER INSERT ON studio_record_state
BEGIN
  DELETE FROM studio_records WHERE studio_id=NEW.studio_id;
  INSERT INTO studio_records
    SELECT NEW.studio_id,field.key,
      CASE WHEN field.key='models' THEN entry.key ELSE json_extract(entry.value,'$.id') END AS identifier,
      CASE WHEN field.key='models' THEN row_number() OVER (PARTITION BY field.key ORDER BY entry.id)-1 ELSE entry.key END,NEW.baseline,entry.value
    FROM studio_workspaces w,json_each(w.payload) field,
      json_each(CASE WHEN field.type IN ('array','object') THEN field.value END) entry
    WHERE w.studio_id=NEW.studio_id AND field.key IN ('projects','services','ideas','transactions','models')
      AND entry.type='object'
      AND (field.key='models' OR json_type(CASE WHEN entry.type='object' THEN entry.value END,'$.id')='text')
    GROUP BY field.key,identifier HAVING count(*)=1 AND length(identifier) BETWEEN 1 AND 180;
  UPDATE studio_record_state SET verified=1 WHERE studio_id=NEW.studio_id AND
    (SELECT payload FROM rebuilt_modules WHERE studio_id=NEW.studio_id)=
    (SELECT json(payload) FROM studio_workspaces WHERE studio_id=NEW.studio_id);
END;
--> statement-breakpoint
INSERT INTO studio_record_state(studio_id,baseline) SELECT studio_id,revision FROM studio_workspaces;
--> statement-breakpoint
CREATE TRIGGER modules_initial AFTER INSERT ON studio_workspaces
BEGIN
  DELETE FROM studio_record_state WHERE studio_id=NEW.studio_id;
  INSERT INTO studio_record_state(studio_id,baseline) VALUES (NEW.studio_id,NEW.revision);
END;
--> statement-breakpoint
CREATE TRIGGER modules_sync AFTER UPDATE OF payload ON studio_workspaces
BEGIN
  DELETE FROM studio_record_state WHERE studio_id=NEW.studio_id;
  INSERT INTO studio_record_state(studio_id,baseline) VALUES (NEW.studio_id,NEW.revision);
END;
--> statement-breakpoint
CREATE TRIGGER modules_cleanup AFTER DELETE ON studio_workspaces
BEGIN
  DELETE FROM studio_records WHERE studio_id=OLD.studio_id;
  DELETE FROM studio_record_state WHERE studio_id=OLD.studio_id;
END;
--> statement-breakpoint
CREATE VIEW workspace_modules AS
SELECT w.studio_id,w.revision,w.change_info,w.row_mode,w.task_counter,
  CASE WHEN s.verified=1 THEN (SELECT payload FROM rebuilt_modules WHERE studio_id=w.studio_id)
    ELSE w.payload END AS payload
FROM studio_workspaces w LEFT JOIN studio_record_state s ON s.studio_id=w.studio_id;
--> statement-breakpoint
DROP TRIGGER studio_save_previous;
--> statement-breakpoint
DROP VIEW workspace_current;
--> statement-breakpoint
-- Existing documents stay intact. While row_mode is set, task rows are authoritative.
CREATE VIEW workspace_current AS
SELECT studio_id,revision,change_info,CASE WHEN row_mode=0 THEN payload ELSE
  json_set(CASE WHEN task_counter IS NULL THEN payload ELSE json_set(payload,'$.nextTaskNumber',task_counter) END,
    '$.tasks',json((SELECT json_group_array(json(item)) FROM
      (SELECT t.payload AS item FROM studio_tasks t WHERE t.studio_id=w.studio_id ORDER BY position)))) END AS payload
FROM workspace_modules w;
--> statement-breakpoint
CREATE TRIGGER studio_save_previous BEFORE UPDATE OF revision ON studio_workspaces
BEGIN
  -- Keep the state before the first change of each active UTC day.
  INSERT INTO studio_history VALUES (OLD.studio_id, OLD.revision, CASE
    WHEN json_extract(NEW.change_info,'$.record') IS NOT NULL AND
      EXISTS (SELECT 1 FROM studio_history WHERE studio_id=OLD.studio_id AND backup_day=date('now'))
    THEN json_array(json_extract(NEW.change_info,'$.record'),
      (SELECT position FROM studio_records WHERE studio_id=OLD.studio_id AND kind=json_extract(NEW.change_info,'$.kind') AND record_id=json_extract(NEW.change_info,'$.record')),
      json((SELECT payload FROM studio_records WHERE studio_id=OLD.studio_id AND kind=json_extract(NEW.change_info,'$.kind') AND record_id=json_extract(NEW.change_info,'$.record'))),
      NULL,json_extract(NEW.change_info,'$.kind'))
    WHEN json_extract(NEW.change_info,'$.card') IS NOT NULL AND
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
