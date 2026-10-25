CREATE TABLE sv_source_chunks (
 source_id text NOT NULL REFERENCES sv_sources(id) ON DELETE CASCADE,
 position integer NOT NULL CHECK(position>=0),content text NOT NULL,
 PRIMARY KEY(source_id,position)
);
ALTER TABLE sv_editor_uploads ADD COLUMN processing_started_at timestamptz;
ALTER TABLE sv_editor_uploads ADD COLUMN processing_id text;
