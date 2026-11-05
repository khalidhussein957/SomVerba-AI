'use client';
import {confirmAction} from '@/lib/app-dialogs';

import {useUiText} from "@/i18n/use-ui-text";
import { useState } from 'react';
import {Link as Link} from "@/i18n/navigation";
import { useQuery,useMutation,useQueryClient } from '@tanstack/react-query';
import { PostgresQueryProvider,request } from '@/lib/postgres/client';
import type { Workspace } from '@/server/postgres/workspaces';
import { AuthPanel } from '../workspace';
import { Research } from './research';

export function Teams(options:{google:boolean;github:boolean}) {
  return <PostgresQueryProvider><Session {...options}/></PostgresQueryProvider>;
}
function Session(options:{google:boolean;github:boolean}) {
  const ui = useUiText();

  const session=useQuery({queryKey:['postgres-session'],queryFn:()=>request<{user:{id:string;emailVerified:boolean}}|null>('auth/get-session'),retry:false,refetchInterval:1500});
  return <main className="mx-auto max-w-4xl space-y-6 p-6 [&_button]:rounded [&_button]:border [&_button]:p-2 [&_input]:rounded [&_input]:border [&_input]:p-2 [&_select]:border [&_select]:p-2">
    <h1 className="text-2xl font-semibold">{ui("Teams and workspaces")}</h1>
    <nav className="flex gap-4"><Link href="/postgres">{ui("Defence projects")}</Link><Link href="/dashboard/postgres-documents">{ui("Documents")}</Link></nav>
    {session.isPending?<p role="status">{ui("Loading session…")}</p>:session.error?<p role="alert">{session.error.message}</p>:session.data?.user.emailVerified?<TeamList key={session.data.user.id} userId={session.data.user.id}/>:<AuthPanel {...options} callbackURL="/postgres/teams"/>}
  </main>;
}
type Invitation={id:string;name:string;role:string};
function TeamList({userId}:{userId:string}) {
  const ui = useUiText();

  const cache=useQueryClient();const key=['postgres',userId,'workspaces'];
  const [name,setName]=useState('');const [selected,setSelected]=useState('');
  const [requestId,setRequestId]=useState(()=>crypto.randomUUID());
  const list=useQuery({queryKey:key,queryFn:()=>request<Workspace[]>('workspaces'),refetchInterval:1500});
  const invitations=useQuery({queryKey:[...key,'invitations'],queryFn:()=>request<Invitation[]>('workspaces/invitations'),refetchInterval:1500});
  const refresh=()=>cache.invalidateQueries({queryKey:key});
  const create=useMutation({mutationFn:()=>request<Workspace>('workspaces',{name,requestId}),onSuccess:row=>{setName('');setRequestId(crypto.randomUUID());setSelected(row.id);void refresh();}});
  const respond=useMutation({mutationFn:(input:{id:string;accept:boolean})=>request(`workspaces/invitations/${input.id}`,{accept:input.accept}),onSuccess:()=>{void refresh();}});
  const personal=useMutation({mutationFn:()=>request<Workspace>('workspaces/personal',{}),onSuccess:row=>{setSelected(row.id);void refresh();}});
  return <>
    <form className="flex gap-3" onSubmit={e=>{e.preventDefault();create.mutate();}}><label>{ui("Team name ")}<input required maxLength={200} value={name} disabled={create.isPending} onChange={e=>{setName(e.target.value);setRequestId(crypto.randomUUID());}}/></label><button disabled={create.isPending}>{ui("Create team")}</button></form>
    <button disabled={personal.isPending} onClick={()=>personal.mutate()}>{ui("Open personal workspace")}</button>
    {[list.error,invitations.error,create.error,respond.error,personal.error].filter(Boolean).map((error,i)=><p role="alert" key={i}>{error!.message}</p>)}
    {list.isPending && <p role="status">{ui("Loading workspaces…")}</p>}
    <ul>{list.data?.map(row=><li key={row.id}><button onClick={()=>setSelected(row.id)} aria-pressed={selected===row.id}>{row.name} ({row.role})</button></li>)}</ul>
    <section aria-label={ui("Workspace invitations")}><h2>{ui("Invitations")}</h2>{invitations.data?.map(invite=><div key={invite.id}><span>{invite.name} ({invite.role})</span><button disabled={respond.isPending} onClick={()=>respond.mutate({id:invite.id,accept:true})}>{ui("Accept invitation")}</button><button disabled={respond.isPending} onClick={()=>respond.mutate({id:invite.id,accept:false})}>{ui("Decline invitation")}</button></div>)}</section>
    {list.data?.find(row=>row.id===selected) && <Team key={selected} workspace={list.data.find(row=>row.id===selected)!} userId={userId}/>}
  </>;
}
type Member={id:string;name:string;email:string;role:'admin'|'editor'|'viewer'};
function Team({workspace,userId}:{workspace:Workspace;userId:string}) {
  const ui = useUiText();

  const cache=useQueryClient();const key=['postgres',userId,'workspaces',workspace.id];
  const [email,setEmail]=useState('');const [role,setRole]=useState<Member['role']>('editor');
  const [name,setName]=useState(workspace.name);const [title,setTitle]=useState('');
  const members=useQuery({queryKey:[...key,'members'],queryFn:()=>request<Member[]>(`workspaces/${workspace.id}/members`),refetchInterval:1500});
  const action=useMutation({mutationFn:(input:{path:string;body:unknown})=>request(`workspaces/${workspace.id}/${input.path}`,input.body),onSuccess:()=>{void cache.invalidateQueries({queryKey:['postgres',userId,'workspaces']});}});
  const createDocument=useMutation({mutationFn:()=>request<{id:string}>('documents',{title,workspaceId:workspace.id}),onSuccess:doc=>window.location.assign(`/dashboard/postgres-documents?document=${doc.id}`)});
  return <section className="space-y-4" aria-label={ui("Selected workspace")}><h2>{workspace.name}</h2>
    <p>{workspace.kind==='personal'?ui("Only you can access this workspace."):ui("Members have access to every document in this team. Invitations appear when the recipient signs in with their verified email.")}</p>
    {workspace.role==='admin' && <form onSubmit={e=>{e.preventDefault();action.mutate({path:'rename',body:{name,expectedRevision:workspace.revision}});}}><label>{ui("Workspace name ")}<input required maxLength={200} value={name} onChange={e=>setName(e.target.value)}/></label><button disabled={action.isPending}>{ui("Save name")}</button></form>}
    {workspace.role!=='viewer' && <form onSubmit={e=>{e.preventDefault();createDocument.mutate();}}><label>{ui("Document title ")}<input required maxLength={500} value={title} onChange={e=>setTitle(e.target.value)}/></label><button disabled={createDocument.isPending}>{ui("Create workspace document")}</button></form>}
    {workspace.kind==='team' && workspace.role==='admin' && <form onSubmit={e=>{e.preventDefault();action.mutate({path:'invite',body:{email,role}});}}><label>{ui("Invite email ")}<input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>{ui("Invitation role ")}<select value={role} onChange={e=>setRole(e.target.value as Member['role'])}><option>{ui("editor")}</option><option>{ui("viewer")}</option><option>{ui("admin")}</option></select></label><button disabled={action.isPending}>{ui("Invite member")}</button></form>}
    {action.isSuccess && <p role="status">{ui("Workspace updated.")}</p>}
    {[members.error,action.error,createDocument.error].filter(Boolean).map((error,i)=><p role="alert" key={i}>{error!.message}</p>)}
    <ul>{members.data?.map(member=><li key={member.id} className="flex gap-3"><span>{member.name} ({member.email})</span>
      {workspace.kind==='team' && workspace.role==='admin'?<><select aria-label={`Role for ${member.email}`} disabled={action.isPending} value={member.role} onChange={e=>action.mutate({path:'members',body:{userId:member.id,expectedRole:member.role,role:e.target.value}})}><option>{ui("admin")}</option><option>{ui("editor")}</option><option>{ui("viewer")}</option></select><button disabled={action.isPending} onClick={async ()=>{if(await confirmAction(`Remove ${member.email} from all workspace documents?`))action.mutate({path:'members',body:{userId:member.id,expectedRole:member.role,role:null}});}}>{ui("Remove member")}</button></>:<span>{member.role}</span>}
    </li>)}</ul>
    <Research workspace={workspace} userId={userId}/>
  </section>;
}
