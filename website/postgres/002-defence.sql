ALTER TABLE sv_projects ADD COLUMN IF NOT EXISTS confirmed_plan jsonb;
ALTER TABLE sv_projects ADD COLUMN IF NOT EXISTS evidence jsonb;
ALTER TABLE sv_projects ADD COLUMN IF NOT EXISTS completed boolean NOT NULL DEFAULT false;
CREATE TABLE sv_chapters (
  project_id text NOT NULL REFERENCES sv_projects(id) ON DELETE CASCADE,
  position integer NOT NULL CHECK(position BETWEEN 0 AND 6),
  title text NOT NULL,
  content text NOT NULL DEFAULT '' CHECK(length(content) <= 100000),
  approved_by text REFERENCES sv_auth_user(id),
  approved_at timestamptz,
  PRIMARY KEY(project_id,position),
  CHECK ((approved_by IS NULL) = (approved_at IS NULL))
);
CREATE TABLE sv_research_reports (
  id text PRIMARY KEY,
  project_id text NOT NULL REFERENCES sv_projects(id) ON DELETE CASCADE,
  uploaded_by text NOT NULL REFERENCES sv_auth_user(id),
  name text NOT NULL,
  content text NOT NULL CHECK(length(content) BETWEEN 1 AND 500000),
  sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sv_reports_project ON sv_research_reports(project_id);
