CREATE TABLE studio_documents (
  studio_id TEXT NOT NULL,
  id TEXT NOT NULL,
  version INTEGER NOT NULL,
  owner TEXT,
  title TEXT NOT NULL,
  folder TEXT NOT NULL,
  body TEXT NOT NULL,
  author TEXT NOT NULL,
  created INTEGER NOT NULL,
  PRIMARY KEY(studio_id,id,version)
);
--> statement-breakpoint
CREATE TRIGGER forget_documents AFTER DELETE ON studios
BEGIN
  DELETE FROM studio_documents WHERE studio_id=OLD.id;
END;
