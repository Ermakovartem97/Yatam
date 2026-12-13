CREATE TABLE skill_versions (
  studio_id TEXT NOT NULL, owner TEXT NOT NULL, id TEXT NOT NULL, version INTEGER NOT NULL,
  name TEXT NOT NULL, instruction TEXT NOT NULL, agent TEXT NOT NULL, sources TEXT NOT NULL,
  suggest INTEGER NOT NULL, created INTEGER NOT NULL, provider TEXT, model TEXT,
  PRIMARY KEY(studio_id,owner,id,version)
);
--> statement-breakpoint
CREATE TABLE skill_templates (
  studio_id TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, instruction TEXT NOT NULL,
  PRIMARY KEY(studio_id,id)
);
--> statement-breakpoint
CREATE TABLE skill_results (
  studio_id TEXT NOT NULL, owner TEXT NOT NULL, id TEXT NOT NULL, skill TEXT NOT NULL, version INTEGER NOT NULL,
  agent TEXT NOT NULL, model TEXT NOT NULL, started INTEGER NOT NULL, duration INTEGER NOT NULL, cost REAL,
  score INTEGER NOT NULL, total INTEGER NOT NULL, accepted INTEGER NOT NULL DEFAULT 0,
  document TEXT, source_version INTEGER, offset_start INTEGER, fragment TEXT, question TEXT, proposal TEXT, author TEXT,
  PRIMARY KEY(studio_id,id)
);
--> statement-breakpoint
CREATE INDEX skill_discussion ON skill_results(studio_id,document,started);
--> statement-breakpoint
CREATE TRIGGER forget_skills AFTER DELETE ON studios
BEGIN
  DELETE FROM skill_versions WHERE studio_id=OLD.id;
  DELETE FROM skill_templates WHERE studio_id=OLD.id;
  DELETE FROM skill_results WHERE studio_id=OLD.id;
END;
