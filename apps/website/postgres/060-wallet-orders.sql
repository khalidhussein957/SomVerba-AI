CREATE TABLE sv_wallet_orders (
 id text PRIMARY KEY, account_id text NOT NULL REFERENCES sv_billing_accounts(id),
 user_id text NOT NULL REFERENCES sv_auth_user(id),
 provider text NOT NULL CHECK(provider IN ('waafipay','premier')),
 input_hash text NOT NULL, phone text NOT NULL,
 kind text NOT NULL CHECK(kind IN ('plan','credits','seats')),
 plan_key text, interval text CHECK(interval IN ('month','year')),
 seat_count integer NOT NULL DEFAULT 1 CHECK(seat_count>0),
 credits integer NOT NULL DEFAULT 0 CHECK(credits>=0),
 amount_cents integer NOT NULL CHECK(amount_cents>0),
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','paid','unknown','declined')),
 transaction_id text, reconciliation jsonb, created_at timestamptz NOT NULL DEFAULT now(), paid_at timestamptz,
 UNIQUE(provider,transaction_id)
);
CREATE UNIQUE INDEX sv_wallet_one_unresolved ON sv_wallet_orders(account_id) WHERE status IN ('pending','unknown');
