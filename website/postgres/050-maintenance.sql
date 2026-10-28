ALTER TABLE sv_claims ADD COLUMN orphaned_at timestamptz;
CREATE TABLE sv_maintenance_cursors (job text PRIMARY KEY,last_id text);
CREATE INDEX sv_ai_expired_pending ON sv_ai_requests(expires_at,id) WHERE status='pending';
CREATE INDEX sv_extension_codes_expiry ON sv_extension_codes(expires_at);
CREATE INDEX sv_extension_tokens_expiry ON sv_extension_tokens(expires_at);
