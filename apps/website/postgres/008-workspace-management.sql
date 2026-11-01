ALTER TABLE sv_workspaces ADD COLUMN kind text NOT NULL DEFAULT 'resource' CHECK (kind IN ('resource','personal','team'));
ALTER TABLE sv_workspaces ADD COLUMN owner_id text REFERENCES sv_auth_user(id);
ALTER TABLE sv_workspaces ADD COLUMN revision integer NOT NULL DEFAULT 0 CHECK (revision>=0);
CREATE UNIQUE INDEX sv_personal_workspace_owner ON sv_workspaces(owner_id) WHERE kind='personal';
CREATE TABLE sv_workspace_invitations (
  id text PRIMARY KEY,
  workspace_id text NOT NULL REFERENCES sv_workspaces(id) ON DELETE CASCADE,
  email text NOT NULL,
  role text NOT NULL CHECK (role IN ('admin','editor','viewer')),
  invited_by text NOT NULL REFERENCES sv_auth_user(id),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',
  UNIQUE(workspace_id,email)
);
CREATE INDEX sv_workspace_invitations_email ON sv_workspace_invitations(email);
