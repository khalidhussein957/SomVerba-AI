'use client';

import {useUiText} from "@/i18n/use-ui-text";
import {useQuery} from '@tanstack/react-query';
import {BillingPanel} from '@/components/dashboard/postgres-billing';
import {request} from '@/lib/postgres/client';
import {usePostgresSession} from '@/lib/postgres/session';
import {useUIStore} from '@/stores/ui';
export default function WorkspaceBillingPage(){
  const ui = useUiText();

 const user=usePostgresSession().data?.user.id;const active=useUIStore(s=>s.activeWorkspaceId);
 const query=useQuery({queryKey:['postgres',user,'workspaces'],enabled:!!user,queryFn:()=>request<{id:string;name:string;role:string}[]>('workspaces')});
 const workspace=query.data?.find(row=>row.id===active)??query.data?.[0];
 if(query.error)return <p role="alert">{query.error.message}</p>;
 if(!workspace)return <p>{ui("Select or create a workspace first.")}</p>;
 return <BillingPanel key={workspace.id} workspaceId={workspace.id} canManage={workspace.role==='admin'}/>;
}
