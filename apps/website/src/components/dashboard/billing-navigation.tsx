'use client';
import {Link} from '@/i18n/navigation';
import {useUiText} from '@/i18n/use-ui-text';

export function BillingNavigation({view,workspaceId}:{view:'plans'|'usage';workspaceId?:string}) {
  const ui=useUiText();
  const suffix=workspaceId?`?workspaceId=${encodeURIComponent(workspaceId)}`:'';
  return <nav aria-label={ui('Billing navigation')} className="flex flex-wrap gap-2 border-b pb-3">
    {([{key:'plans',label:'Plans & billing',href:workspaceId?'/dashboard/workspace/billing':'/dashboard/subscription'},
      {key:'usage',label:'Usage',href:workspaceId?'/dashboard/workspace/usage':'/dashboard/usage'}] as const).map(item=><Link key={item.key} href={item.href+suffix} aria-current={view===item.key?'page':undefined}
      className={`inline-flex min-h-11 items-center rounded-lg px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${view===item.key?'bg-primary text-primary-foreground':'text-muted-foreground hover:bg-muted hover:text-foreground'}`}>{ui(item.label)}</Link>)}
  </nav>;
}
