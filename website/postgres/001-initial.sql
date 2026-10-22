CREATE TABLE IF NOT EXISTS sv_workspaces (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200)
);
CREATE TABLE IF NOT EXISTS sv_memberships (
  workspace_id text NOT NULL REFERENCES sv_workspaces(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('admin','editor','viewer')),
  PRIMARY KEY(workspace_id,user_id)
);
CREATE INDEX IF NOT EXISTS sv_memberships_user ON sv_memberships(user_id);
CREATE TABLE IF NOT EXISTS sv_projects (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES sv_workspaces(id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 500),
  rules text NOT NULL CHECK (length(rules) BETWEEN 1 AND 12000),
  chapters integer NOT NULL CHECK (chapters IN (5,7)),
  revision integer NOT NULL DEFAULT 0 CHECK (revision >= 0),
  archived boolean NOT NULL DEFAULT false,
  draft_version integer NOT NULL DEFAULT 0 CHECK (draft_version >= 0),
  draft jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sv_projects_workspace ON sv_projects(workspace_id,updated_at DESC);
CREATE TABLE IF NOT EXISTS sv_documents (
  id text PRIMARY KEY REFERENCES sv_projects(id) ON DELETE CASCADE,
  version integer NOT NULL DEFAULT 0 CHECK (version >= 0),
  content jsonb NOT NULL DEFAULT '{"type":"doc","content":[{"type":"paragraph"}]}'
);
CREATE TABLE IF NOT EXISTS sv_document_steps (
  document_id text NOT NULL REFERENCES sv_documents(id) ON DELETE CASCADE,
  version integer NOT NULL CHECK (version > 0),
  client_id text NOT NULL,
  step jsonb NOT NULL,
  PRIMARY KEY(document_id,version)
);
CREATE TABLE IF NOT EXISTS sv_document_batches (
  document_id text NOT NULL REFERENCES sv_documents(id) ON DELETE CASCADE,
  request_id text NOT NULL,
  user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
  payload jsonb NOT NULL,
  result_version integer NOT NULL,
  PRIMARY KEY(document_id,request_id)
);
CREATE TABLE IF NOT EXISTS sv_document_cursors (
  document_id text NOT NULL REFERENCES sv_documents(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
  session_id text NOT NULL,
  anchor integer NOT NULL CHECK (anchor >= 0),
  head integer NOT NULL CHECK (head >= 0),
  version integer NOT NULL CHECK (version >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(document_id,user_id,session_id)
);
