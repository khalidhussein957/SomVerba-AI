CREATE TABLE sv_writing_profiles (
  user_id text PRIMARY KEY REFERENCES sv_auth_user(id) ON DELETE CASCADE,
  value jsonb NOT NULL DEFAULT '{}',
  revision integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sv_extension_codes (
  code_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
  extension_id text,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '5 minutes',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sv_extension_codes_user ON sv_extension_codes(user_id,created_at);
CREATE TABLE sv_extension_tokens (
  token_hash text PRIMARY KEY,
  user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
  extension_id text,
  expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sv_extension_tokens_user ON sv_extension_tokens(user_id);
CREATE TABLE sv_extension_limits (
  user_id text PRIMARY KEY REFERENCES sv_auth_user(id) ON DELETE CASCADE,
  window_start timestamptz NOT NULL DEFAULT now(),
  count integer NOT NULL DEFAULT 1
);
