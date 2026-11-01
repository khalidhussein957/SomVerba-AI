import type { Pool, PoolClient } from "pg";
import { z } from "zod";
import { ApiError, transaction } from "./db";
import { documentAccess } from "./documents";
import { proposalValueKey } from "../../lib/proposal-storage";
import { parseMentionRefs } from "../../../../../shared/mention-refs";

const body=z.string().trim().min(1).max(8000);
const threadId=z.string().min(1).max(200);
const revision=z.number().int().nonnegative().max(2147483646);
const command=z.discriminatedUnion("kind",[
  z.object({kind:z.literal("create"),requestId:z.uuid(),body,quote:z.string().max(4000)}).strict(),
  z.object({kind:z.literal("reply"),requestId:z.uuid(),threadId,body}).strict(),
  z.object({kind:z.literal("resolve"),requestId:z.uuid(),threadId,expectedRevision:revision,resolved:z.boolean()}).strict(),
  z.object({kind:z.literal("assign"),requestId:z.uuid(),threadId,expectedRevision:revision,assigneeId:z.string().min(1).max(200).nullable()}).strict(),
  z.object({kind:z.literal("delete"),requestId:z.uuid(),threadId,expectedRevision:revision}).strict(),
]);
export type DiscussionCommand=z.infer<typeof command>;
export type CommentThread={id:string;sequence:string;author_id:string;author:string;quote:string;assignee_id:string|null;resolved_at:string|null;revision:number;created_at:string};
export type CommentMessage={id:string;sequence:string;author_id:string;author:string;body:string;created_at:string};
export type DiscussionPage<T>={items:T[];nextCursor:string|null};
export type CommentMessagesPage=DiscussionPage<CommentMessage>&{thread:CommentThread};
export type Notification={id:string;sequence:string;document_id:string;thread_id:string;kind:string;preview:string;read_at:string|null;created_at:string};
function cursor(value:string|null) {
  if(value!==null && !/^[1-9][0-9]{0,17}$/.test(value))throw new ApiError(400,"Invalid discussion cursor");
  return value;
}
function page<T extends {sequence:string}>(rows:T[]):DiscussionPage<T> {
  const items=rows.slice(0,50);return {items,nextCursor:rows.length>50?items.at(-1)!.sequence:null};
}
async function notify(tx:PoolClient,workspaceId:string,documentId:string,thread:string,actor:string,kind:string,targets:string[],preview:string) {
  // Recheck membership at delivery time; a mention never grants access.
  await tx.query(`INSERT INTO sv_notifications(id,user_id,document_id,thread_id,actor_id,kind,preview)
    SELECT gen_random_uuid()::text,user_id,$2,$3,$4,$5,$6 FROM sv_effective_memberships
    WHERE workspace_id=$1 AND user_id=ANY($7::text[]) AND user_id<>$4`,
    [workspaceId,documentId,thread,actor,kind,preview.slice(0,250),[...new Set(targets)]]);
}
export function discussionService(db:Pool) {
  return {
    async list(userId:string,id:string,after:string|null=null) {
      await documentAccess(db,userId,id);
      return page((await db.query<CommentThread>(`SELECT t.*,t.sequence::text,u.name AS author FROM sv_comment_threads t
        JOIN sv_auth_user u ON u.id=t.author_id WHERE document_id=$1 AND ($2::bigint IS NULL OR sequence<$2)
        ORDER BY t.sequence DESC LIMIT 51`,[id,cursor(after)])).rows);
    },
    async messages(userId:string,id:string,thread:string,after:string|null=null) {
      await documentAccess(db,userId,id);
      const row=(await db.query<CommentThread>(`SELECT t.*,t.sequence::text,u.name AS author FROM sv_comment_threads t
        JOIN sv_auth_user u ON u.id=t.author_id WHERE t.id=$1 AND t.document_id=$2`,[thread,id])).rows[0];
      if(!row)throw new ApiError(404,"Comment not found");
      return {...page((await db.query<CommentMessage>(`SELECT m.*,m.sequence::text,u.name AS author FROM sv_comment_messages m
        JOIN sv_auth_user u ON u.id=m.author_id WHERE thread_id=$1 AND ($2::bigint IS NULL OR sequence>$2)
        ORDER BY m.sequence LIMIT 51`,[thread,cursor(after)])).rows),thread:row};
    },
    async people(userId:string,id:string) {
      const access=await documentAccess(db,userId,id);
      return (await db.query<{id:string;name:string}>(`SELECT u.id,u.name FROM sv_effective_memberships m JOIN sv_auth_user u ON u.id=m.user_id
        WHERE workspace_id=$1 ORDER BY u.name,u.id LIMIT 500`,[access.workspace_id])).rows;
    },
    async write(userId:string,id:string,raw:unknown):Promise<{id:string}> {
      const input=command.parse(raw);
      return transaction(db,async tx=>{
        const access=await documentAccess(tx,userId,id,true);
        const prior=(await tx.query("SELECT user_id,payload,result FROM sv_discussion_requests WHERE document_id=$1 AND request_id=$2",[id,input.requestId])).rows[0];
        if(prior) {
          if(prior.user_id!==userId || proposalValueKey(prior.payload)!==proposalValueKey(input))throw new ApiError(409,"Request identifier was already used");
          return prior.result;
        }
        const thread=input.kind==="create"?input.requestId:input.threadId;
        if(input.kind==="create")await tx.query("INSERT INTO sv_comment_threads(id,document_id,author_id,quote) VALUES($1,$2,$3,$4)",[thread,id,userId,input.quote]);
        else {
          const row=(await tx.query("SELECT revision FROM sv_comment_threads WHERE id=$1 AND document_id=$2 FOR UPDATE",[thread,id])).rows[0];
          if(!row)throw new ApiError(404,"Comment not found");
          if("expectedRevision" in input && row.revision!==input.expectedRevision)throw new ApiError(409,"Comment changed; review the latest thread");
        }
        if(input.kind==="create" || input.kind==="reply") {
          const targets=input.kind==="create"
            ? (await tx.query("SELECT user_id AS id FROM sv_effective_memberships WHERE workspace_id=$1 AND role='admin'",[access.workspace_id])).rows
            : (await tx.query("SELECT DISTINCT author_id AS id FROM sv_comment_messages WHERE thread_id=$1",[thread])).rows;
          await tx.query("INSERT INTO sv_comment_messages(id,thread_id,author_id,body) VALUES($1,$2,$3,$4)",[crypto.randomUUID(),thread,userId,input.body]);
          await tx.query("UPDATE sv_comment_threads SET revision=revision+1 WHERE id=$1",[thread]);
          await notify(tx,access.workspace_id,id,thread,userId,input.kind==="create"?"comment":"reply",targets.map(t=>t.id),input.body);
          await notify(tx,access.workspace_id,id,thread,userId,"mention",parseMentionRefs(input.body).map(m=>m.userId),input.body);
        } else if(input.kind==="resolve")await tx.query(`UPDATE sv_comment_threads SET resolved_at=CASE WHEN $2 THEN now() ELSE NULL END,
          resolved_by=CASE WHEN $2 THEN $3 ELSE NULL END,revision=revision+1 WHERE id=$1`,[thread,input.resolved,userId]);
        else if(input.kind==="assign") {
          if(input.assigneeId)await documentAccess(tx,input.assigneeId,id);
          await tx.query("UPDATE sv_comment_threads SET assignee_id=$2,revision=revision+1 WHERE id=$1",[thread,input.assigneeId]);
          if(input.assigneeId)await notify(tx,access.workspace_id,id,thread,userId,"assignment",[input.assigneeId],"You were assigned a document comment");
        } else await tx.query("DELETE FROM sv_comment_threads WHERE id=$1",[thread]);
        const result={id:thread};
        await tx.query("INSERT INTO sv_discussion_requests(document_id,request_id,user_id,payload,result) VALUES($1,$2,$3,$4::jsonb,$5::jsonb)",[id,input.requestId,userId,JSON.stringify(input),JSON.stringify(result)]);
        return result;
      });
    },
    async inbox(userId:string,after:string|null=null) {
      return page((await db.query<Notification>(`SELECT n.*,n.sequence::text FROM sv_notifications n
        JOIN sv_documents d ON d.id=n.document_id LEFT JOIN sv_projects p ON p.id=d.project_id
        JOIN sv_effective_memberships m ON m.workspace_id=coalesce(d.workspace_id,p.workspace_id) AND m.user_id=n.user_id
        WHERE n.user_id=$1 AND ($2::bigint IS NULL OR n.sequence<$2) ORDER BY n.sequence DESC LIMIT 51`,[userId,cursor(after)])).rows);
    },
    async markRead(userId:string,raw:unknown) {
      const {id}=z.object({id:z.uuid().nullable()}).strict().parse(raw);
      await db.query("UPDATE sv_notifications SET read_at=coalesce(read_at,now()) WHERE user_id=$1 AND ($2::text IS NULL OR id=$2)",[userId,id]);
      return {saved:true};
    },
  };
}
