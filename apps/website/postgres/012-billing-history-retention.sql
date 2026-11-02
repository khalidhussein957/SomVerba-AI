-- A removed workspace must not erase payment/usage audit records or fail on
-- their account foreign keys. Detached accounts remain inaccessible by scope.
ALTER TABLE sv_billing_accounts DROP CONSTRAINT sv_billing_accounts_workspace_id_fkey;
ALTER TABLE sv_billing_accounts ADD CONSTRAINT sv_billing_accounts_workspace_id_fkey
 FOREIGN KEY(workspace_id) REFERENCES sv_workspaces(id) ON DELETE SET NULL;
ALTER TABLE sv_billing_accounts DROP CONSTRAINT sv_billing_accounts_check;
ALTER TABLE sv_billing_accounts ADD CONSTRAINT sv_billing_accounts_scope
 CHECK(user_id IS NULL OR workspace_id IS NULL);
