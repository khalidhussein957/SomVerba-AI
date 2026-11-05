'use client';
import {useQuery} from '@tanstack/react-query';
import {useUiText} from '@/i18n/use-ui-text';
import {Link} from '@/i18n/navigation';
import {request} from '@/lib/postgres/client';
import {usePostgresSession} from '@/lib/postgres/session';
import {UsageCard,useUsage} from './usage-card';
import {CreditsCard} from './credits-card';
import {WalletBilling} from './wallet-billing';
import {Button} from '@/components/ui/button';

export function UsagePanel({workspaceId,workspaceName,canManage=true,creditCheckout}:{workspaceId?:string;workspaceName?:string;canManage?:boolean;creditCheckout?:'success'|'cancel'}) {
  const ui=useUiText();
  const user=usePostgresSession().data?.user.id;
  const usage=useUsage(workspaceId);
  const fallback=!!workspaceId&&usage.data?.effectiveWorkspaceId===null;
  const suffix=workspaceId?`?workspaceId=${encodeURIComponent(workspaceId)}`:'';
  const summary=useQuery({queryKey:['postgres',user,'billing',workspaceId??'personal','status'],queryFn:()=>request<{hasSnapCustomer:boolean}>('billing/status'+suffix),enabled:!!user&&canManage&&!!usage.data&&!fallback});
  const wallets=useQuery({queryKey:['postgres',user,'wallets',workspaceId],queryFn:()=>request<{providers:string[]}>('billing/wallets'+suffix),enabled:!!user&&canManage&&!!usage.data&&!fallback});
  return <section className="min-w-0 space-y-6">
    <header className="space-y-2"><h1 className="text-3xl font-semibold">{ui('Usage')}</h1><p className="break-words text-muted-foreground">{workspaceName??ui('Personal account')}</p><p>{ui('Track your monthly allowance and prepaid credits.')}</p></header>
    {creditCheckout&&<p role="status" className="max-w-prose rounded-xl border bg-muted/40 p-4">{ui(creditCheckout==='success'?'Checkout returned. Payment may still be pending server verification. Credits appear only after verification; check your balance and activity before paying again.':'Checkout was cancelled. Check your credit balance and activity before starting another payment.')}</p>}
    {fallback&&<div className="space-y-2 rounded-xl border bg-muted/40 p-4"><p>{ui('This workspace uses your personal AI allowance. Workspace credits are not used.')}</p><Link href="/dashboard/usage" className="inline-flex min-h-11 items-center font-medium text-primary underline">{ui('View personal usage')}</Link></div>}
    <UsageCard workspaceId={workspaceId}/>
    {usage.data&&!usage.error&&!fallback&&<>
      {!canManage&&<p className="text-sm text-muted-foreground">{ui('Only workspace admins can manage payments.')}</p>}
      <CreditsCard workspaceId={workspaceId} canBuy={canManage&&((!!summary.data?.hasSnapCustomer&&!summary.error)||(!!wallets.data&&!wallets.error&&wallets.data.providers.length===0))}/>
      {canManage&&wallets.isPending&&<p role="status">{ui('Loading payment options…')}</p>}
      {canManage&&wallets.error&&<div role="alert"><p>{wallets.error.message}</p><Button variant="outline" onClick={()=>void wallets.refetch()}>{ui('Try again')}</Button></div>}
      {canManage&&summary.error&&<div role="alert"><p>{summary.error.message}</p><Button variant="outline" onClick={()=>void summary.refetch()}>{ui('Try again')}</Button></div>}
      {canManage&&!!wallets.data?.providers.length&&<WalletBilling workspaceId={workspaceId} purpose="credits"/>}
    </>}
  </section>;
}
