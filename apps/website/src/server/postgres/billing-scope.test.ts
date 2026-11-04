// @vitest-environment node
import {afterEach, expect, test, vi} from 'vitest';
import type {Pool} from 'pg';
import {SEED_PLANS} from '../../../../../shared/plans';
import {billingService} from './billing';
import type {BillingAccount} from './entitlements';
import type {PaymentProvider} from './payments/provider';

afterEach(() => vi.unstubAllEnvs());

// Keep the real service, entitlements, authorization checks and transaction
// helper. Only SQL storage and the external payment provider are replaced.
function fixture(workspacePlan = 'team', status: string | null = 'active') {
  const workspaceId = 'team & research/one';
  const personal: BillingAccount = {id:'user:owner', user_id:'owner', workspace_id:null,
    plan_key:'pro', status:null, credits:17, customer_id:'personal-customer', subscription_id:null,
    interval:null, current_period_end:null, cancel_at_period_end:false, latest_invoice_url:null, last_event_at:null};
  const workspace: BillingAccount = {...personal, id:`workspace:${workspaceId}`, user_id:null,
    workspace_id:workspaceId, plan_key:workspacePlan, status, credits:91, customer_id:'team-customer'};
  const query = vi.fn(async (sql:string, values:unknown[] = []) => {
    const rows = (items:unknown[] = []) => ({rows:items, rowCount:items.length});
    if (['BEGIN','COMMIT','ROLLBACK'].includes(sql)) return rows();
    if (sql.startsWith('SELECT id FROM sv_auth_user')) return rows([{id:values[0]}]);
    if (sql.startsWith('SELECT organization_id FROM sv_workspaces')) return rows([{organization_id:null}]);
    if (sql.startsWith('SELECT w.id,w.name,w.kind,w.revision,m.role')) {
      return rows(values[0] === workspaceId && values[1] !== 'outsider'
        ? [{id:workspaceId, name:'Research', kind:'team', revision:1, role:values[1] === 'owner' ? 'admin' : values[1]}]
        : []);
    }
    if (sql.startsWith('INSERT INTO sv_billing_accounts') || sql.startsWith('INSERT INTO sv_plans') ||
        sql.startsWith('INSERT INTO sv_credit_packs') || sql.startsWith('INSERT INTO sv_credit_orders')) return rows();
    if (sql.startsWith('SELECT * FROM sv_billing_accounts')) return rows([values[0] === workspace.id ? workspace : personal]);
    if (sql.startsWith('SELECT config FROM sv_plans')) return rows([{config:SEED_PLANS.find(plan => plan.key === values[0])}]);
    if (sql.startsWith('SELECT * FROM sv_ai_usage')) return rows([values[0] === workspace.id
      ? {small_count:23, large_count:5} : {small_count:7, large_count:2}]);
    if (sql.startsWith('SELECT * FROM sv_credit_orders')) return rows();
    if (sql.startsWith('SELECT * FROM sv_credit_packs')) return rows([{key:'credits_100', credits:100, price_cents:200}]);
    throw new Error(`Unexpected billing scope SQL: ${sql}`);
  });
  const db = {query, connect:async () => ({query, release:vi.fn()})} as unknown as Pool;
  const createOneTimeCheckout = vi.fn(async (_input:Parameters<PaymentProvider['createOneTimeCheckout']>[0]) => ({id:'checkout', url:'https://pay.test/checkout'}));
  const createPortalSession = vi.fn(async (_input:Parameters<PaymentProvider['createPortalSession']>[0]) => ({url:'https://pay.test/portal'}));
  const provider = {createOneTimeCheckout, createPortalSession} as unknown as PaymentProvider;
  vi.stubEnv('NEON_AUTH_URL', 'https://app.test');
  return {service:billingService(db,provider), workspaceId, workspace, query, createOneTimeCheckout, createPortalSession};
}

test('personal usage explicitly identifies the personal account and its credits', async () => {
  const {service} = fixture();
  expect(await service.usage('owner')).toMatchObject({requestedWorkspaceId:null, effectiveWorkspaceId:null,
    planKey:'pro', smallCount:7, largeCount:2, credits:17});
});

test('active Team usage reports the requested workspace and shared credits', async () => {
  const {service, workspaceId} = fixture();
  expect(await service.usage('editor',workspaceId)).toMatchObject({requestedWorkspaceId:workspaceId,
    effectiveWorkspaceId:workspaceId, planKey:'team', smallCount:23, largeCount:5, credits:91});
});

test.each(['free','expired'])('%s workspace usage identifies its personal fallback and keeps personal credits', async kind => {
  const {service, workspaceId, workspace} = fixture(kind === 'free' ? 'free' : 'team', kind === 'free' ? null : 'prepaid');
  workspace.current_period_end = new Date(0);
  expect(await service.usage('owner',workspaceId)).toMatchObject({requestedWorkspaceId:workspaceId,
    effectiveWorkspaceId:null, planKey:'pro', smallCount:7, largeCount:2, credits:17});
});

test.each([false,true])('credit checkout preserves personal/workspace usage scope (workspace=%s)', async scoped => {
  const {service, workspaceId, createOneTimeCheckout} = fixture();
  await service.buyCredits('owner',{requestId:crypto.randomUUID(), packKey:'credits_100', ...(scoped ? {workspaceId} : {})});
  const checkout = createOneTimeCheckout.mock.calls[0][0];
  for (const [url,result] of [[checkout.successUrl,'success'],[checkout.cancelUrl,'cancel']]) {
    const parsed = new URL(url);
    expect(parsed.origin).toBe('https://app.test');
    expect(parsed.pathname).toBe(scoped ? '/dashboard/workspace/usage' : '/dashboard/usage');
    expect([...parsed.searchParams]).toEqual(scoped ? [['workspaceId',workspaceId],['credits',result]] : [['credits',result]]);
  }
});

test.each([false,true])('billing portal preserves subscription scope (workspace=%s)', async scoped => {
  const {service, workspaceId, createPortalSession} = fixture();
  await service.change('owner','portal',scoped ? {workspaceId} : {});
  const parsed = new URL(createPortalSession.mock.calls[0][0].returnUrl);
  expect(parsed.pathname).toBe(scoped ? '/dashboard/workspace/billing' : '/dashboard/subscription');
  expect(parsed.searchParams.get('workspaceId')).toBe(scoped ? workspaceId : null);
});

test('workspace fallback still requires membership', async () => {
  const {service,workspaceId} = fixture('free',null);
  await expect(service.usage('outsider',workspaceId)).rejects.toMatchObject({status:404});
});

test.each(['outsider','editor','viewer'])('%s cannot purchase workspace credits or open its billing portal', async user => {
  const {service,workspaceId,createOneTimeCheckout,createPortalSession,query} = fixture();
  const status = user === 'outsider' ? 404 : 403;
  await expect(service.buyCredits(user,{workspaceId,requestId:crypto.randomUUID(),packKey:'credits_100'})).rejects.toMatchObject({status});
  await expect(service.change(user,'portal',{workspaceId})).rejects.toMatchObject({status});
  expect(createOneTimeCheckout).not.toHaveBeenCalled();
  expect(createPortalSession).not.toHaveBeenCalled();
  expect(query.mock.calls.filter(([sql]) => sql === 'ROLLBACK')).toHaveLength(2);
});

test('personal fallback does not authorize a workspace credit purchase without Team access', async () => {
  const {service,workspaceId,createOneTimeCheckout} = fixture('free',null);
  await expect(service.buyCredits('owner',{workspaceId,requestId:crypto.randomUUID(),packKey:'credits_100'})).rejects.toMatchObject({status:403});
  expect(createOneTimeCheckout).not.toHaveBeenCalled();
});
