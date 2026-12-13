CREATE TABLE connect_devices (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL,
  account TEXT NOT NULL,
  name TEXT NOT NULL,
  secret_hash TEXT NOT NULL UNIQUE,
  last_seen INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE INDEX connect_owner ON connect_devices(user_id);
--> statement-breakpoint
ALTER TABLE studio_connect ADD COLUMN device_id TEXT;
--> statement-breakpoint
ALTER TABLE studio_connect ADD COLUMN agent_id TEXT;
--> statement-breakpoint
ALTER TABLE studio_connect ADD COLUMN agent_revision INTEGER;
--> statement-breakpoint
ALTER TABLE studio_connect ADD COLUMN label TEXT;
--> statement-breakpoint
CREATE INDEX connect_queue ON studio_connect(device_id,state,expires_at);
--> statement-breakpoint
CREATE TRIGGER connect_forget AFTER DELETE ON connect_devices
BEGIN
  DELETE FROM studio_connect WHERE device_id=OLD.id AND state IN ('pending','claimed');
END;
--> statement-breakpoint
CREATE TRIGGER connect_edit_agent AFTER UPDATE ON studio_agents WHEN NEW.revision<>OLD.revision OR NEW.enabled=0
BEGIN
  DELETE FROM studio_connect WHERE studio_id=OLD.studio_id AND agent_id=OLD.id AND state IN ('pending','claimed');
END;
--> statement-breakpoint
CREATE TRIGGER connect_delete_agent AFTER DELETE ON studio_agents
BEGIN
  DELETE FROM studio_connect WHERE studio_id=OLD.studio_id AND agent_id=OLD.id AND state IN ('pending','claimed');
END;
