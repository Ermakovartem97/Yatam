CREATE TABLE studio_connect (
  studio_id TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  task_id TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL,
  id TEXT NOT NULL,
  state TEXT NOT NULL,
  token_hash TEXT UNIQUE,
  prompt TEXT,
  answer TEXT,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (studio_id,user_id,task_id)
);
--> statement-breakpoint
CREATE INDEX studio_connect_expiry ON studio_connect(expires_at);
--> statement-breakpoint
CREATE TRIGGER connect_archive AFTER UPDATE OF archived ON studios WHEN NEW.archived=1
BEGIN
  DELETE FROM studio_connect WHERE studio_id=OLD.id;
END;
--> statement-breakpoint
CREATE TRIGGER connect_remove_member AFTER DELETE ON studio_members
BEGIN
  DELETE FROM studio_connect WHERE studio_id=OLD.studio_id AND email=OLD.email;
END;
--> statement-breakpoint
CREATE TRIGGER connect_change_role AFTER UPDATE OF role ON studio_members WHEN NEW.role<>OLD.role
BEGIN
  DELETE FROM studio_connect WHERE studio_id=OLD.studio_id AND email=OLD.email;
END;
