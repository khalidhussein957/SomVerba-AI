'use client';
import {Link as Link} from "@/i18n/navigation";
import {useSearchParams} from "next/navigation";
import {authAlternateUrl} from '@/lib/pending-plan';
export function AuthAlternateLink({href,children}:{href:string;children:React.ReactNode}){
  const params=useSearchParams();
  return <Link href={authAlternateUrl(href,new URLSearchParams(params))} className="font-medium text-foreground underline underline-offset-4">{children}</Link>;
}
