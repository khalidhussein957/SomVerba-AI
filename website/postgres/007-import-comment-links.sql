-- Keep legacy row identities for later notification reconciliation.
-- A deleted imported thread remains a tombstone, not a reason to recreate it.
CREATE TABLE sv_import_comment_threads (
  source text NOT NULL,
  legacy_id text NOT NULL,
  run_id text NOT NULL REFERENCES sv_import_runs(id),
  thread_id text REFERENCES sv_comment_threads(id) ON DELETE SET NULL,
  PRIMARY KEY(source,legacy_id)
);
