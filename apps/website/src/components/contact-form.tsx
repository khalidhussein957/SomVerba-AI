"use client";

import {useUiText} from "@/i18n/use-ui-text";
import {useState,useSyncExternalStore,type FormEvent} from 'react';
import {Send} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Label} from '@/components/ui/label';
import {contactEmail,contactMailto} from '@/lib/public-links';
const subscribeToHydration=()=>()=>{};
export function ContactForm(){
  const ui = useUiText();

 const hydrated=useSyncExternalStore(subscribeToHydration,()=>true,()=>false);
 const [error,setError]=useState('');
 function submit(event:FormEvent<HTMLFormElement>){event.preventDefault();const data=new FormData(event.currentTarget);try{const url=contactMailto({name:String(data.get('name')??''),email:String(data.get('email')??''),subject:String(data.get('subject')??''),message:String(data.get('message')??'')});setError('');window.open(url,'_self');}catch(error){setError(error instanceof Error?error.message:'Could not open an email draft.');}}
 return (          <form onSubmit={submit} className="rounded-3xl border border-border bg-card p-6 shadow-xl shadow-foreground/5 sm:p-9">
            <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-primary">
              {ui("Send a message")}</p>
            <h2 className="mt-3 text-2xl font-semibold tracking-tight">
              {ui("Tell us what's on your mind.")}</h2>
            <fieldset disabled={!hydrated} className="mt-8 grid gap-5">
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="grid gap-2">
                  <Label htmlFor="name">{ui("Name")}</Label>
                  <Input name="name" required maxLength={100} id="name" placeholder={ui("Your name")} />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="email">{ui("Email")}</Label>
                  <Input
                    id="email" name="email" required maxLength={254}
                    type="email"
                    placeholder={ui("you@example.com")}
                  />
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="subject">{ui("Subject")}</Label>
                <Input name="subject" required maxLength={160} id="subject" placeholder={ui("What's this about?")} />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="message">{ui("Message")}</Label>
                <textarea
                  id="message" name="message" required maxLength={2000}
                  rows={6}
                  placeholder={ui("How can we help?")}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div className="flex flex-col-reverse items-start justify-between gap-3 sm:flex-row sm:items-center">
                <p className="text-xs text-muted-foreground">
                  {ui("Opens your email app. Review and send the draft there.")}</p>
                <Button type="submit" className="w-full sm:w-fit">
                  <Send className="size-4" />{ui(" Open email draft")}</Button>
              </div>
            </fieldset>
            <noscript><p className="mt-4 text-sm">{ui("This form needs JavaScript to compose an email safely. Email ")}<a className="underline" href={`mailto:${contactEmail}`}>{contactEmail}</a>{ui(" directly instead.")}</p></noscript>
            {error && <p role="alert" className="mt-4 text-sm text-destructive">{error}</p>}
          </form>);
}
