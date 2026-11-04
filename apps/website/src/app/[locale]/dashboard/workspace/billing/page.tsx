import {WorkspaceBillingView} from '@/components/dashboard/workspace-billing-view';
export default async function WorkspaceBillingPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  return <WorkspaceBillingView view="plans" workspaceId={typeof params.workspaceId==='string'?params.workspaceId:undefined}/>;
}
