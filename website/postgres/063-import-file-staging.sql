-- Explicit import staging is separate from upload token expiry.
ALTER TABLE sv_editor_uploads ADD COLUMN import_expires_at timestamptz;
ALTER TABLE sv_editor_uploads ADD COLUMN import_parent_id text
 REFERENCES sv_editor_uploads(id) ON DELETE SET NULL;
CREATE INDEX sv_editor_uploads_import_expiry ON sv_editor_uploads(import_expires_at)
 WHERE import_expires_at IS NOT NULL;
