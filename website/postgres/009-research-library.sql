CREATE TABLE sv_sources (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES sv_workspaces(id) ON DELETE CASCADE,
  created_by text NOT NULL REFERENCES sv_auth_user(id),
  doi text,
  provider text NOT NULL,
  external_id text,
  metadata jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX sv_sources_doi ON sv_sources(workspace_id,doi) WHERE doi IS NOT NULL;
CREATE UNIQUE INDEX sv_sources_provider ON sv_sources(workspace_id,provider,external_id) WHERE external_id IS NOT NULL;
CREATE INDEX sv_sources_workspace ON sv_sources(workspace_id,id);
CREATE TABLE sv_source_identifiers (
  workspace_id text NOT NULL REFERENCES sv_workspaces(id) ON DELETE CASCADE,
  provider text NOT NULL,
  external_id text NOT NULL,
  source_id text NOT NULL REFERENCES sv_sources(id) ON DELETE CASCADE,
  PRIMARY KEY(workspace_id,provider,external_id)
);
CREATE TABLE sv_research_limits (
  user_id text PRIMARY KEY REFERENCES sv_auth_user(id) ON DELETE CASCADE,
  window_start timestamptz NOT NULL DEFAULT now(),
  count integer NOT NULL DEFAULT 1
);
