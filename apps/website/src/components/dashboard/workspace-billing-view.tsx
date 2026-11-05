'use client';
import {useQuery} from '@tanstack/react-query';
import {usePostgresSession} from '@/lib/postgres/session';
import {request} from '@/lib/postgres/client';
import {useUIStore} from '@/stores/ui';
import {useUiText} from '@/i18n/use-ui-text';
import {Link} from '@/i18n/navigation';
import {Button} from '@/components/ui/button';
import {BillingNavigation} from './billing-navigation';
import {BillingPanel} from './postgres-billing';
import {UsagePanel} from './usage-panel';

export function WorkspaceBillingView({view,workspaceId,creditCheckout}:{view:'plans'|'usage';workspaceId?:string;creditCheckout?:'success'|'cancel'}) {
  const ui=useUiText();
  const user=usePostgresSession().data?.user.id;
  const active=useUIStore(s=>s.activeWorkspaceId);
  const query=useQuery({queryKey:['postgres',user,'workspaces'],enabled:!!user,queryFn:()=>request<{id:string;name:string;role:string}[]>('workspaces')});
  if(query.isPending)return <p role="status">{ui('Loading workspace…')}</p>;
  if(query.error)return <div role="alert"><p>{query.error.message}</p><Button variant="outline" onClick={()=>void query.refetch()}>{ui('Try again')}</Button></div>;
  // A checkout return must never silently switch to a different workspace.
  const workspace=workspaceId?query.data?.find(row=>row.id===workspaceId):query.data?.find(row=>row.id===active)??query.data?.[0];
  if(!workspace)return <div className="space-y-3"><p>{ui(workspaceId?'This workspace is unavailable or you no longer have access.':'Select or create a workspace first.')}</p><Link href="/dashboard/workspace/settings" className="inline-flex min-h-11 items-center text-primary underline">{ui('Workspace settings')}</Link></div>;
  const canManage=workspace.role==='admin';
  return <div className="mx-auto w-full min-w-0 max-w-5xl space-y-6">
    <BillingNavigation view={view} workspaceId={workspace.id}/>
    {view==='plans'?<BillingPanel key={workspace.id} workspaceId={workspace.id} workspaceName={workspace.name} canManage={canManage}/>:<UsagePanel key={workspace.id} workspaceId={workspace.id} workspaceName={workspace.name} canManage={canManage} creditCheckout={creditCheckout}/>}
  </div>;
}
