-- Admin-only staging. These tables have no application HTTP endpoints.
CREATE TABLE sv_import_runs (
  id text PRIMARY KEY,
  source text NOT NULL,
  manifest jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sv_import_files (
  run_id text NOT NULL REFERENCES sv_import_runs(id),
  path text NOT NULL,
  sha256 text NOT NULL,
  content bytea NOT NULL,
  PRIMARY KEY(run_id,path)
);
CREATE TABLE sv_import_projects (
  source text NOT NULL,
  legacy_id text NOT NULL,
  run_id text NOT NULL REFERENCES sv_import_runs(id),
  project_id text NOT NULL REFERENCES sv_projects(id),
  PRIMARY KEY(source,legacy_id)
);
