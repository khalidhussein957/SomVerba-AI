CREATE TABLE sv_organizations (
 id text PRIMARY KEY,name text NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
 slug text UNIQUE,email_domain text UNIQUE,system_prompt text NOT NULL DEFAULT '',
 created_by text NOT NULL REFERENCES sv_auth_user(id),created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sv_org_memberships (
 organization_id text NOT NULL REFERENCES sv_organizations(id) ON DELETE CASCADE,
 user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('student','faculty','supervisor','orgAdmin')),
 PRIMARY KEY(organization_id,user_id)
);
CREATE INDEX sv_org_memberships_user ON sv_org_memberships(user_id);
ALTER TABLE sv_workspaces ADD COLUMN organization_id text REFERENCES sv_organizations(id) ON DELETE SET NULL;
ALTER TABLE sv_workspaces ADD COLUMN system_prompt text NOT NULL DEFAULT '' CHECK(length(system_prompt)<=2000);
ALTER TABLE sv_workspaces ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
CREATE TABLE sv_assignments (
 id text PRIMARY KEY,organization_id text NOT NULL REFERENCES sv_organizations(id) ON DELETE CASCADE,
 owner_user_id text NOT NULL REFERENCES sv_auth_user(id),title text NOT NULL,
 description text,due_date bigint,template_document_id text REFERENCES sv_documents(id) ON DELETE SET NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sv_student_assignments (
 id text PRIMARY KEY,assignment_id text NOT NULL REFERENCES sv_assignments(id) ON DELETE CASCADE,
 student_user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
 workspace_id text NOT NULL UNIQUE REFERENCES sv_workspaces(id) ON DELETE CASCADE,
 document_id text REFERENCES sv_documents(id) ON DELETE SET NULL,
 status text NOT NULL DEFAULT 'assigned' CHECK(status IN ('assigned','in-progress','submitted','graded')),
 submitted_at timestamptz,UNIQUE(assignment_id,student_user_id)
);
CREATE TABLE sv_org_invitations (
 id text PRIMARY KEY,organization_id text NOT NULL REFERENCES sv_organizations(id) ON DELETE CASCADE,
 email text NOT NULL,role text NOT NULL CHECK(role IN ('student','faculty','supervisor','orgAdmin')),
 invited_by text NOT NULL REFERENCES sv_auth_user(id),assignment_id text REFERENCES sv_assignments(id) ON DELETE CASCADE,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(organization_id,email)
);
CREATE VIEW sv_effective_memberships AS
SELECT workspace_id,user_id,CASE max(rank) WHEN 3 THEN 'admin' WHEN 2 THEN 'editor' ELSE 'viewer' END AS role FROM (
 SELECT workspace_id,user_id,CASE role WHEN 'admin' THEN 3 WHEN 'editor' THEN 2 ELSE 1 END AS rank FROM sv_memberships
 UNION ALL
 SELECT w.id,m.user_id,CASE m.role WHEN 'orgAdmin' THEN 3 ELSE 1 END FROM sv_workspaces w JOIN sv_org_memberships m ON m.organization_id=w.organization_id WHERE m.role IN ('orgAdmin','supervisor')
 UNION ALL
 SELECT s.workspace_id,a.owner_user_id,2 FROM sv_student_assignments s JOIN sv_assignments a ON a.id=s.assignment_id
 JOIN sv_workspaces w ON w.id=s.workspace_id AND w.organization_id=a.organization_id
 JOIN sv_org_memberships m ON m.organization_id=a.organization_id AND m.user_id=a.owner_user_id WHERE m.role='faculty'
 UNION ALL
 SELECT s.workspace_id,s.student_user_id,2 FROM sv_student_assignments s JOIN sv_assignments a ON a.id=s.assignment_id
 JOIN sv_org_memberships m ON m.organization_id=a.organization_id AND m.user_id=s.student_user_id
) access GROUP BY workspace_id,user_id;
