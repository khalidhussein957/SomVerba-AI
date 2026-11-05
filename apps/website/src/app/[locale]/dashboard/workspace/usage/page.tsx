import {WorkspaceBillingView} from '@/components/dashboard/workspace-billing-view';
export default async function WorkspaceUsagePage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}) {
  const params=await searchParams;
  const creditCheckout=params.credits==='success'||params.credits==='cancel'?params.credits:undefined;
  return <WorkspaceBillingView view="usage" workspaceId={typeof params.workspaceId==='string'?params.workspaceId:undefined} creditCheckout={creditCheckout}/>;
}
