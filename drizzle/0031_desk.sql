CREATE TABLE desk_items (
  studio TEXT NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  owner TEXT NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, stamp TEXT NOT NULL,
  PRIMARY KEY(studio,owner,kind,key)
);
--> statement-breakpoint
ALTER TABLE ai_runs ADD COLUMN task_ref TEXT;
--> statement-breakpoint
ALTER TABLE ai_runs ADD COLUMN project_ref TEXT;
--> statement-breakpoint
ALTER TABLE ai_runs ADD COLUMN cost REAL;
--> statement-breakpoint
CREATE TABLE comment_mentions (
  sequence INTEGER NOT NULL REFERENCES studio_task_comments(sequence) ON DELETE CASCADE,
  person TEXT NOT NULL, PRIMARY KEY(sequence,person)
);
