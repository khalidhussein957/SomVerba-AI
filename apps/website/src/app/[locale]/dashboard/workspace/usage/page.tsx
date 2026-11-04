import {WorkspaceBillingView} from '@/components/dashboard/workspace-billing-view';
export default async function WorkspaceUsagePage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  return <WorkspaceBillingView view="usage" workspaceId={typeof params.workspaceId==='string'?params.workspaceId:undefined}/>;
}
