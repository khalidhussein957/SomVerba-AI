ALTER TABLE sv_documents ADD COLUMN created_by text REFERENCES sv_auth_user(id);
ALTER TABLE sv_documents ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
UPDATE sv_documents d SET created_by=w.owner_id FROM sv_workspaces w WHERE d.workspace_id=w.id;
ALTER TABLE sv_memberships ADD COLUMN joined_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE sv_org_memberships ADD COLUMN joined_at timestamptz NOT NULL DEFAULT now();
