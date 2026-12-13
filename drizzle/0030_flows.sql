CREATE TABLE flows (
  studio TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  id TEXT PRIMARY KEY, owner TEXT NOT NULL, config TEXT NOT NULL,
  state TEXT NOT NULL, next INTEGER, cursor INTEGER NOT NULL,
  current_run TEXT, started INTEGER, note TEXT,
  created INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX flows_due ON flows(state,next);
--> statement-breakpoint
CREATE TABLE flow_runs (
  flow TEXT NOT NULL REFERENCES flows(id) ON DELETE CASCADE,
  event TEXT NOT NULL, id TEXT PRIMARY KEY, started INTEGER NOT NULL,
  status TEXT NOT NULL, body TEXT, calls INTEGER DEFAULT 0, cost REAL DEFAULT 0,
  published INTEGER DEFAULT 0, UNIQUE(flow,event)
);
--> statement-breakpoint
CREATE TRIGGER flows_revoke AFTER UPDATE OF archived,hidden_modules,creator_email,ai_auto ON studios
BEGIN
  UPDATE flows SET state='paused',note='Проверь доступ и включи сценарий заново.'
  WHERE studio=NEW.id AND state IN ('on','running') AND
  (NEW.archived OR NEW.creator_email IS NOT OLD.creator_email OR
    (OLD.ai_auto AND NOT NEW.ai_auto AND json_extract(config,'$.calls')>0) OR
    EXISTS (SELECT 1 FROM json_each(NEW.hidden_modules) WHERE value IN ('flows','tasks')
      OR (value='projects' AND json_extract(config,'$.project') IS NOT NULL)
      OR (value='documents' AND json_extract(config,'$.output')='document')));
END;
--> statement-breakpoint
CREATE TRIGGER flows_task_closed AFTER UPDATE OF payload ON studio_tasks
WHEN EXISTS(SELECT 1 FROM flows WHERE studio=NEW.studio_id AND state IN ('on','running','paused') AND json_extract(config,'$.task')=NEW.task_id)
BEGIN
  UPDATE flows SET state='closed',note='Задача закрыта',next=NULL
  WHERE studio=NEW.studio_id AND json_extract(config,'$.task')=NEW.task_id AND state IN ('on','running','paused')
  AND EXISTS(SELECT 1 FROM studio_workspaces w, json_each(COALESCE(json_extract(w.payload,'$.taskColumns'),'[{"id":"done","done":true}]')) c
    WHERE w.studio_id=NEW.studio_id AND json_extract(c.value,'$.id')=json_extract(NEW.payload,'$.stage') AND json_extract(c.value,'$.done'));
END;
--> statement-breakpoint
CREATE TRIGGER flows_task_removed AFTER DELETE ON studio_tasks
BEGIN
  UPDATE flows SET state='closed',note='Задача удалена',next=NULL
    WHERE studio=OLD.studio_id AND state IN ('on','running','paused') AND json_extract(config,'$.task')=OLD.task_id;
END;
--> statement-breakpoint
CREATE TABLE flow_activity (
  studio_id TEXT NOT NULL, task_id TEXT NOT NULL, activity INTEGER NOT NULL,
  PRIMARY KEY(studio_id,task_id),
  FOREIGN KEY(studio_id,task_id) REFERENCES studio_tasks(studio_id,task_id) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TRIGGER flows_activity_insert AFTER INSERT ON studio_tasks
BEGIN
  INSERT INTO flow_activity VALUES(NEW.studio_id,NEW.task_id,unixepoch()*1000)
    ON CONFLICT(studio_id,task_id) DO UPDATE SET activity=excluded.activity;
END;
--> statement-breakpoint
CREATE TRIGGER flows_activity_update AFTER UPDATE OF payload ON studio_tasks WHEN OLD.payload<>NEW.payload
BEGIN
  INSERT INTO flow_activity VALUES(NEW.studio_id,NEW.task_id,unixepoch()*1000)
    ON CONFLICT(studio_id,task_id) DO UPDATE SET activity=excluded.activity;
END;
--> statement-breakpoint
CREATE TRIGGER flows_agent_changed AFTER UPDATE OF revision,enabled ON studio_agents
BEGIN
  UPDATE flows SET state='paused',note='Исполнитель изменён. Проверь команду перед новым запуском.'
    WHERE studio=OLD.studio_id AND state IN ('on','running') AND
      (json_extract(config,'$.team[0].id')=OLD.id OR json_extract(config,'$.team[1].id')=OLD.id);
END;
--> statement-breakpoint
CREATE TRIGGER flows_agent_removed AFTER DELETE ON studio_agents
BEGIN
  UPDATE flows SET state='paused',note='Исполнитель изменён. Проверь команду перед новым запуском.'
    WHERE studio=OLD.studio_id AND state IN ('on','running') AND
      (json_extract(config,'$.team[0].id')=OLD.id OR json_extract(config,'$.team[1].id')=OLD.id);
END;
