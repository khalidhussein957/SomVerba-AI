CREATE TABLE sv_plans (key text PRIMARY KEY, config jsonb NOT NULL);
CREATE TABLE sv_user_admins (user_id text PRIMARY KEY REFERENCES sv_auth_user(id) ON DELETE CASCADE);
CREATE TABLE sv_billing_accounts (
 id text PRIMARY KEY, user_id text REFERENCES sv_auth_user(id) ON DELETE CASCADE,
 workspace_id text REFERENCES sv_workspaces(id) ON DELETE CASCADE,
 plan_key text NOT NULL DEFAULT 'free', customer_id text, subscription_id text UNIQUE,
 status text, interval text CHECK(interval IN ('month','year')), current_period_end timestamptz,
 cancel_at_period_end boolean NOT NULL DEFAULT false, last_event_at timestamptz,
 latest_invoice_url text, seat_count integer NOT NULL DEFAULT 3 CHECK(seat_count>0),seat_item_id text,credits integer NOT NULL DEFAULT 0 CHECK(credits>=0),
 CHECK((user_id IS NULL)<>(workspace_id IS NULL)), UNIQUE(user_id), UNIQUE(workspace_id)
);
CREATE TABLE sv_ai_usage (
 account_id text NOT NULL REFERENCES sv_billing_accounts(id) ON DELETE CASCADE,
 month text NOT NULL, small_count integer NOT NULL DEFAULT 0 CHECK(small_count>=0),
 large_count integer NOT NULL DEFAULT 0 CHECK(large_count>=0), research_count integer NOT NULL DEFAULT 0,
 PRIMARY KEY(account_id,month)
);
CREATE TABLE sv_conversations (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
 title text NOT NULL DEFAULT 'New chat', created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sv_conversations_user ON sv_conversations(user_id,updated_at DESC,id);
CREATE TABLE sv_ai_requests (
 id text PRIMARY KEY, user_id text NOT NULL REFERENCES sv_auth_user(id) ON DELETE CASCADE,
 account_id text NOT NULL REFERENCES sv_billing_accounts(id), workspace_id text REFERENCES sv_workspaces(id) ON DELETE SET NULL,conversation_id text REFERENCES sv_conversations(id) ON DELETE SET NULL,
 input_hash text NOT NULL, feature text NOT NULL, tier text NOT NULL CHECK(tier IN ('small','large')), month text NOT NULL,
 credit_cost integer NOT NULL DEFAULT 0, status text NOT NULL CHECK(status IN ('pending','completed','failed')),
 model text NOT NULL, input_tokens integer NOT NULL DEFAULT 0, output_tokens integer NOT NULL DEFAULT 0,
 cost_micro_usd bigint NOT NULL DEFAULT 0, result jsonb, error text,
 created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '10 minutes', completed_at timestamptz
);
CREATE INDEX sv_ai_requests_user ON sv_ai_requests(user_id,created_at DESC);
CREATE INDEX sv_ai_requests_workspace ON sv_ai_requests(workspace_id,created_at DESC);
CREATE UNIQUE INDEX sv_ai_conversation_pending ON sv_ai_requests(conversation_id) WHERE conversation_id IS NOT NULL AND status='pending';
CREATE TABLE sv_chat_messages (
 id bigserial PRIMARY KEY, conversation_id text NOT NULL REFERENCES sv_conversations(id) ON DELETE CASCADE,
 request_id text NOT NULL REFERENCES sv_ai_requests(id) ON DELETE CASCADE,
 role text NOT NULL CHECK(role IN ('user','assistant')), content text NOT NULL, model text,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(request_id,role)
);
CREATE INDEX sv_chat_messages_conversation ON sv_chat_messages(conversation_id,id);
CREATE TABLE sv_ai_feedback (request_id text PRIMARY KEY REFERENCES sv_ai_requests(id) ON DELETE CASCADE, user_id text NOT NULL REFERENCES sv_auth_user(id),rating text NOT NULL CHECK(rating IN ('up','down')),comment text,updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sv_credit_packs (key text PRIMARY KEY, credits integer NOT NULL CHECK(credits>0),price_cents integer NOT NULL CHECK(price_cents>0),active boolean NOT NULL DEFAULT true);
CREATE TABLE sv_credit_costs (feature text PRIMARY KEY,cost integer NOT NULL CHECK(cost>0));
CREATE TABLE sv_credit_orders (
 id text PRIMARY KEY, account_id text NOT NULL REFERENCES sv_billing_accounts(id),user_id text NOT NULL REFERENCES sv_auth_user(id),
 pack_key text NOT NULL,credits integer NOT NULL CHECK(credits>0),amount_cents integer NOT NULL CHECK(amount_cents>0),
 checkout_id text UNIQUE,payment_id text UNIQUE,status text NOT NULL DEFAULT 'pending',url text,created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sv_credit_ledger (id bigserial PRIMARY KEY,account_id text NOT NULL REFERENCES sv_billing_accounts(id),delta integer NOT NULL,reason text NOT NULL,reference text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(account_id,reason,reference));
CREATE TABLE sv_billing_events (id text PRIMARY KEY,type text NOT NULL,payload text NOT NULL,livemode boolean NOT NULL,processed_at timestamptz NOT NULL DEFAULT now(),outcome text);
CREATE TABLE sv_invoices (id text PRIMARY KEY,account_id text NOT NULL REFERENCES sv_billing_accounts(id),amount_cents integer NOT NULL,currency text NOT NULL,status text NOT NULL,url text,paid_at timestamptz,updated_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE sv_checkout_requests (id text PRIMARY KEY,account_id text NOT NULL REFERENCES sv_billing_accounts(id),plan_key text NOT NULL,interval text NOT NULL,subscription_id text,url text,created_at timestamptz NOT NULL DEFAULT now());
