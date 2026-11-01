CREATE TABLE sv_editor_uploads (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES sv_auth_user(id),
 workspace_id text REFERENCES sv_workspaces(id) ON DELETE CASCADE,
 document_id text REFERENCES sv_documents(id) ON DELETE CASCADE,
 purpose text NOT NULL CHECK(purpose IN ('image','import','research')),
 token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes',
 content_type text, bytes bytea, name text, state text NOT NULL DEFAULT 'pending', error text,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sv_editor_uploads_workspace ON sv_editor_uploads(workspace_id);
ALTER TABLE sv_sources ADD COLUMN file_id text REFERENCES sv_editor_uploads(id) ON DELETE CASCADE;
CREATE TABLE sv_claims (
 id text PRIMARY KEY,document_id text NOT NULL REFERENCES sv_documents(id) ON DELETE CASCADE,
 author_id text NOT NULL REFERENCES sv_auth_user(id),text text NOT NULL CHECK(length(text) BETWEEN 1 AND 1000),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sv_claim_evidence (
 claim_id text NOT NULL REFERENCES sv_claims(id) ON DELETE CASCADE,
 source_id text NOT NULL REFERENCES sv_sources(id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('supporting','conflicting')),quote text NOT NULL,
 PRIMARY KEY(claim_id,source_id)
);
CREATE TABLE sv_document_mentions (
 document_id text NOT NULL REFERENCES sv_documents(id) ON DELETE CASCADE,
 user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
 actor_id text NOT NULL REFERENCES sv_auth_user(id),created_at timestamptz NOT NULL DEFAULT now(),read_at timestamptz,
 PRIMARY KEY(document_id,user_id,actor_id)
);
CREATE TABLE sv_editor_thread_anchors (
 document_id text NOT NULL REFERENCES sv_documents(id) ON DELETE CASCADE,
 anchor text NOT NULL,thread_id text NOT NULL REFERENCES sv_comment_threads(id) ON DELETE CASCADE,
 PRIMARY KEY(document_id,anchor)
);
