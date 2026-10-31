ALTER TABLE sv_editor_uploads ADD COLUMN object_key text UNIQUE;
ALTER TABLE sv_editor_uploads ADD COLUMN byte_size bigint CHECK (byte_size>=0);
UPDATE sv_editor_uploads SET byte_size=octet_length(bytes) WHERE bytes IS NOT NULL;

-- Durable cleanup survives document/workspace/account cascades and Worker failure.
CREATE TABLE sv_file_deletions (
 object_key text PRIMARY KEY,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION sv_queue_file_deletion() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF OLD.object_key IS NOT NULL THEN
  INSERT INTO sv_file_deletions(object_key) VALUES(OLD.object_key) ON CONFLICT DO NOTHING;
 END IF;
 RETURN OLD;
END;
$$;
CREATE TRIGGER sv_editor_uploads_r2_delete AFTER DELETE ON sv_editor_uploads
FOR EACH ROW EXECUTE FUNCTION sv_queue_file_deletion();

-- Report text remains collaborative application data; its original is a private file.
ALTER TABLE sv_research_reports ADD COLUMN original_file_id text
 REFERENCES sv_editor_uploads(id) ON DELETE SET NULL;
CREATE FUNCTION sv_delete_report_file() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 DELETE FROM sv_editor_uploads WHERE id=OLD.original_file_id;
 RETURN OLD;
END;
$$;
CREATE TRIGGER sv_research_reports_file_delete AFTER DELETE ON sv_research_reports
FOR EACH ROW EXECUTE FUNCTION sv_delete_report_file();
