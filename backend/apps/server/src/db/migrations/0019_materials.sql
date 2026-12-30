ALTER TABLE project_document ADD COLUMN material_tags text NOT NULL DEFAULT '[]';
--> statement-breakpoint
ALTER TABLE project_document ADD COLUMN material_source text;
--> statement-breakpoint
CREATE INDEX project_material_idx ON project_document (project_id,kind,updated_at);
--> statement-breakpoint
-- Check the material token inside db.batch, before touching either search index.
CREATE VIEW material_version_check AS
  SELECT id, project_id, updated_at FROM project_document WHERE 0;
--> statement-breakpoint
CREATE TRIGGER check_material_version INSTEAD OF INSERT ON material_version_check
BEGIN
  SELECT CASE WHEN NEW.updated_at IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM project_document WHERE id=NEW.id AND project_id=NEW.project_id
      AND kind='material' AND updated_at=NEW.updated_at
  ) THEN RAISE(ABORT,'stale_content') END;
  SELECT CASE WHEN NEW.updated_at IS NULL AND (
    EXISTS (SELECT 1 FROM project_document WHERE id=NEW.id) OR
    EXISTS (SELECT 1 FROM story_chunk WHERE source_type='document' AND source_id=NEW.id) OR
    EXISTS (SELECT 1 FROM story_chunk_fts WHERE source_type='document' AND source_id=NEW.id)
  ) THEN RAISE(ABORT,'material_delete_failed') END;
END;
