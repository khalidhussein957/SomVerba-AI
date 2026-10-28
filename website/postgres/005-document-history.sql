CREATE TABLE sv_document_versions (
  id text PRIMARY KEY,
  sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  document_id text NOT NULL REFERENCES sv_documents(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES sv_auth_user(id),
  title text NOT NULL,
  content jsonb NOT NULL,
  source text NOT NULL CHECK (source IN ('manual','auto','restore-checkpoint','import')),
  label text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  request_id text,
  request_payload jsonb,
  UNIQUE(document_id,request_id)
);
CREATE INDEX sv_document_versions_document ON sv_document_versions(document_id,sequence DESC);
