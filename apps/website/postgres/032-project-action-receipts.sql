CREATE TABLE sv_project_action_receipts (
 request_id text PRIMARY KEY,user_id text NOT NULL REFERENCES sv_auth_user(id),
 project_id text NOT NULL REFERENCES sv_projects(id) ON DELETE CASCADE,
 input_hash text NOT NULL,result jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT now()
);
