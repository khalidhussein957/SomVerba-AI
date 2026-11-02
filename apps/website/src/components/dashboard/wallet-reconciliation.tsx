'use client';

import {useUiText} from "@/i18n/use-ui-text";
import {useState} from 'react';
import {useMutation} from '@tanstack/react-query';
import {request} from '@/lib/postgres/client';
export function WalletReconciliation(){
  const ui = useUiText();

 const [id,setId]=useState(''),[status,setStatus]=useState<'paid'|'declined'>('paid'),[transactionId,setTransactionId]=useState(''),[note,setNote]=useState(''),[confirmed,setConfirmed]=useState(false);
 const resolve=useMutation({mutationFn:()=>request('billing/wallet-reconcile',{requestId:id,status,...(status==='paid'?{transactionId}:{}),note,confirmedInMerchantPortal:confirmed})});
 return <section className="space-y-3 rounded border p-4"><h2 className="text-xl">{ui("Wallet payment reconciliation")}</h2><p>{ui("Wait at least 10 minutes after initiation. Verify the exact payer, amount, order reference and final outcome in the merchant portal before resolving. This records an existing outcome; it never charges or refunds a wallet.")}</p><form className="grid gap-3" onSubmit={event=>{event.preventDefault();resolve.mutate();}}><label>{ui("Wallet order ID ")}<input required value={id} onChange={event=>setId(event.target.value)}/></label><label>{ui("Verified outcome ")}<select value={status} onChange={event=>setStatus(event.target.value as 'paid'|'declined')}><option value="paid">{ui("Paid")}</option><option value="declined">{ui("Not charged / definitively declined")}</option></select></label>{status==='paid'&&<label>{ui("Merchant transaction ID ")}<input required maxLength={200} value={transactionId} onChange={event=>setTransactionId(event.target.value)}/></label>}<label>{ui("Verification evidence ")}<textarea required minLength={20} maxLength={2000} value={note} onChange={event=>setNote(event.target.value)}/></label><label><input type="checkbox" required checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>{ui(" I verified the exact transaction in the merchant portal")}</label><button disabled={resolve.isPending||!confirmed}>{ui("Record verified outcome")}</button></form>{resolve.error&&<p role="alert">{resolve.error.message}</p>}{resolve.isSuccess&&<p role="status">{ui("Wallet outcome recorded.")}</p>}</section>;
}
