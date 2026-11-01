CREATE TABLE sv_comment_threads (
  id text PRIMARY KEY,
  sequence bigserial UNIQUE NOT NULL,
  document_id text NOT NULL REFERENCES sv_documents(id) ON DELETE CASCADE,
  author_id text NOT NULL REFERENCES sv_auth_user(id),
  quote text NOT NULL DEFAULT '' CHECK (length(quote)<=4000),
  assignee_id text REFERENCES sv_auth_user(id),
  resolved_at timestamptz,
  resolved_by text REFERENCES sv_auth_user(id),
  revision integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sv_comment_threads_document ON sv_comment_threads(document_id,sequence DESC);
CREATE TABLE sv_comment_messages (
  id text PRIMARY KEY,
  sequence bigserial UNIQUE NOT NULL,
  thread_id text NOT NULL REFERENCES sv_comment_threads(id) ON DELETE CASCADE,
  author_id text NOT NULL REFERENCES sv_auth_user(id),
  body text NOT NULL CHECK (length(body) BETWEEN 1 AND 8000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sv_comment_messages_thread ON sv_comment_messages(thread_id,sequence);
CREATE TABLE sv_discussion_requests (
  document_id text NOT NULL REFERENCES sv_documents(id) ON DELETE CASCADE,
  request_id text NOT NULL,
  user_id text NOT NULL REFERENCES sv_auth_user(id),
  payload jsonb NOT NULL,
  result jsonb NOT NULL,
  PRIMARY KEY(document_id,request_id)
);
CREATE TABLE sv_notifications (
  id text PRIMARY KEY,
  sequence bigserial UNIQUE NOT NULL,
  user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
  document_id text NOT NULL REFERENCES sv_documents(id) ON DELETE CASCADE,
  thread_id text NOT NULL REFERENCES sv_comment_threads(id) ON DELETE CASCADE,
  actor_id text NOT NULL REFERENCES sv_auth_user(id),
  kind text NOT NULL CHECK (kind IN ('comment','reply','mention','assignment')),
  preview text NOT NULL,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sv_notifications_user ON sv_notifications(user_id,sequence DESC);
