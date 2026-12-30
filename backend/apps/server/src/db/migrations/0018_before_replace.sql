-- SQLite does not support extending an existing CHECK in place.
CREATE TABLE "content_revision_next" (
  "id" text PRIMARY KEY NOT NULL,
  "project_id" text NOT NULL REFERENCES "project" ("id") ON DELETE CASCADE,
  "target_type" text NOT NULL CHECK ("target_type" IN ('chapter', 'document')),
  "target_id" text NOT NULL,
  "content" text NOT NULL,
  "word_count" integer NOT NULL,
  "reason" text NOT NULL CHECK ("reason" IN ('auto', 'before_ai', 'manual', 'restore', 'before_replace')),
  "label" text,
  "created_at" integer NOT NULL
);
--> statement-breakpoint
INSERT INTO content_revision_next
  SELECT id, project_id, target_type, target_id, content, word_count, reason, label, created_at
  FROM content_revision;
--> statement-breakpoint
DROP TABLE content_revision;
--> statement-breakpoint
ALTER TABLE content_revision_next RENAME TO content_revision;
--> statement-breakpoint
CREATE INDEX content_revision_target_idx
  ON content_revision (project_id, target_type, target_id, created_at);
--> statement-breakpoint
-- A write-only view keeps the compare, history and update together. A missed
-- predicate or a silently ignored INSERT/UPDATE must abort the entire db.batch.
CREATE VIEW chapter_replacement (
  project_id, chapter_id, old_content, old_count, old_time,
  revision_id, saved_ms, new_content, new_count, new_time
) AS SELECT NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL WHERE 0;
--> statement-breakpoint
CREATE TRIGGER replace_checked_chapter INSTEAD OF INSERT ON chapter_replacement
BEGIN
  INSERT INTO content_revision (id,project_id,target_type,target_id,content,word_count,reason,created_at)
    SELECT NEW.revision_id,NEW.project_id,'chapter',c.id,c.content,NEW.old_count,'before_replace',NEW.saved_ms
    FROM chapter c JOIN work w ON w.id=c.work_id
    WHERE c.id=NEW.chapter_id AND w.project_id=NEW.project_id
      AND c.updated_at=NEW.old_time AND c.content=NEW.old_content;
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT,'stale_content') END;
  UPDATE chapter SET content=NEW.new_content, word_count=NEW.new_count, updated_at=NEW.new_time
    WHERE id=NEW.chapter_id AND updated_at=NEW.old_time AND content=NEW.old_content
      AND work_id IN (SELECT id FROM work WHERE project_id=NEW.project_id)
      AND EXISTS (SELECT 1 FROM content_revision WHERE id=NEW.revision_id);
  SELECT CASE WHEN changes() <> 1 THEN RAISE(ABORT,'stale_content') END;
END;
