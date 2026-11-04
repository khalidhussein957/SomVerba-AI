// @vitest-environment node
import {expect, test, vi} from 'vitest';
import type {Pool} from 'pg';

vi.mock('./entitlements', () => ({
  billingAccount: async () => ({id:'account', credits:10}),
  loadPlan: async () => ({key:'free', displayName:'Free', allowedIntents:['fix'], maxInputChars:12000,
    smallThresholdChars:12000, smallModel:'gpt-4o-mini', largeModel:'gpt-4o-mini', monthlyQuotaSmall:0, monthlyQuotaLarge:0}),
  monthKey: () => '2026-11',
}));
import {aiService} from './ai';

test('lost completion COMMIT acknowledgement preserves the charged result and same-ID retry recovers it', async () => {
  // Keep the real aiService and transaction helper. This narrow SQL double
  // commits state before losing the reply, unlike a mock that merely rejects.
  type State = {row: Record<string, unknown> | null; credits:number; spends:number; refunds:number};
  let committed:State = {row:null, credits:10, spends:0, refunds:0};
  let pending:State | null = null;
  let loseCompletionReply = true;
  const query = vi.fn(async (sql:string, values:unknown[] = []) => {
    const rows = (items:unknown[] = []) => ({rows:items, rowCount:items.length});
    if (sql === 'BEGIN') {pending=structuredClone(committed); return rows();}
    if (sql === 'COMMIT') {
      committed=pending!; pending=null;
      if (loseCompletionReply && committed.row?.status === 'completed') {
        loseCompletionReply=false;
        throw new Error('Connection lost after COMMIT reached PostgreSQL');
      }
      return rows();
    }
    if (sql === 'ROLLBACK') {pending=null; return rows();}
    const state=pending!;
    if (sql.includes('pg_advisory_xact_lock')) return rows();
    if (sql.startsWith('SELECT id FROM sv_auth_user')) return rows([{id:'student'}]);
    if (sql.includes("to_regclass('sv_writing_profiles')")) return rows([{name:null}]);
    if (sql.startsWith('SELECT * FROM sv_ai_requests WHERE user_id=')) return rows(); // no expired requests
    if (sql.startsWith('SELECT * FROM sv_ai_requests WHERE id=')) return rows(state.row ? [structuredClone(state.row)] : []);
    if (sql.startsWith('SELECT count(*)')) return rows([{n:state.row ? 1 : 0}]);
    if (sql.startsWith('INSERT INTO sv_ai_usage')) return rows();
    if (sql.startsWith('SELECT * FROM sv_ai_usage')) return rows([{small_count:0,large_count:0}]);
    if (sql.startsWith('SELECT cost FROM sv_credit_costs')) return rows();
    if (sql.startsWith('UPDATE sv_billing_accounts SET credits=credits-')) {state.credits-=Number(values[1]); return rows();}
    if (sql.startsWith('UPDATE sv_billing_accounts SET credits=credits+')) {state.credits+=Number(values[1]); return rows();}
    if (sql.startsWith('INSERT INTO sv_credit_ledger')) {
      if (sql.includes("'spend'")) state.spends++; else state.refunds++;
      return rows();
    }
    if (sql.startsWith('INSERT INTO sv_ai_requests')) {
      state.row={id:values[0],user_id:values[1],account_id:values[2],conversation_id:null,input_hash:values[4],
        feature:values[5],tier:values[6],month:values[7],credit_cost:values[8],model:values[9],status:'pending',
        created_at:new Date(),expires_at:new Date(Date.now()+60000),result:null};
      return rows([structuredClone(state.row)]);
    }
    if (sql.startsWith("UPDATE sv_ai_requests SET status='completed'")) {
      state.row!.status='completed'; state.row!.result=values[1]; return rows();
    }
    if (sql.startsWith("UPDATE sv_ai_requests SET status='failed'")) {
      if (state.row!.status !== 'pending') return rows();
      state.row!.status='failed'; return rows([{id:values[0]}]);
    }
    throw new Error(`Unexpected SQL in commit-ack regression: ${sql}`);
  });
  const release=vi.fn();
  const db={connect:async()=>({query,release})} as unknown as Pool;
  const output={text:'Corrected passage',model:'gpt-4o-mini',provider:'openai' as const,inputTokens:4,outputTokens:3,attempts:[]};
  const generate=vi.fn(async()=>output), ai=aiService(db,generate);
  const input={requestId:crypto.randomUUID(),text:'Original passage',intent:'fix' as const};
  await expect(ai.rewrite('student',input)).rejects.toMatchObject({status:502,code:undefined});
  expect(committed).toMatchObject({row:{status:'completed'},credits:9,spends:1,refunds:0});
  await expect(ai.rewrite('student',input)).resolves.toMatchObject({text:output.text,requestId:input.requestId});
  expect(generate).toHaveBeenCalledTimes(1);
  expect(committed).toMatchObject({row:{status:'completed'},credits:9,spends:1,refunds:0});
  expect(query.mock.calls.filter(([sql]) => sql === 'ROLLBACK')).toHaveLength(1);
});
