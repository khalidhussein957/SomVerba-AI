-- Project notes keep their project ID; standalone documents own a workspace.
ALTER TABLE sv_documents DROP CONSTRAINT sv_documents_id_fkey;
ALTER TABLE sv_documents ADD COLUMN project_id text REFERENCES sv_projects(id) ON DELETE CASCADE;
UPDATE sv_documents SET project_id=id;
ALTER TABLE sv_documents ADD COLUMN workspace_id text REFERENCES sv_workspaces(id) ON DELETE CASCADE;
ALTER TABLE sv_documents ADD COLUMN title text NOT NULL DEFAULT 'Untitled document' CHECK (length(title) BETWEEN 1 AND 500);
ALTER TABLE sv_documents ADD COLUMN revision integer NOT NULL DEFAULT 0;
ALTER TABLE sv_documents ADD COLUMN archived boolean NOT NULL DEFAULT false;
ALTER TABLE sv_documents ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE sv_documents ADD CONSTRAINT sv_documents_owner CHECK ((project_id IS NULL) <> (workspace_id IS NULL));
CREATE INDEX sv_documents_workspace ON sv_documents(workspace_id,updated_at DESC);

CREATE TABLE sv_import_documents (
  source text NOT NULL, legacy_id text NOT NULL,
  run_id text NOT NULL REFERENCES sv_import_runs(id),
  document_id text NOT NULL REFERENCES sv_documents(id),
  PRIMARY KEY(source,legacy_id)
);
