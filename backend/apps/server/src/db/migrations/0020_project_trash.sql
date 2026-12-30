ALTER TABLE project ADD COLUMN trashed_at integer;
--> statement-breakpoint
-- FTS5 virtual tables cannot declare foreign keys. Keep index cleanup atomic
-- with the project delete, including for stale rows left by older versions.
CREATE TRIGGER delete_project_search_index AFTER DELETE ON project
BEGIN
  DELETE FROM story_chunk_fts WHERE project_id = OLD.id;
END;
