import type {Pool} from 'pg';
import {z} from 'zod';
import {ApiError} from './db';
const kinds=z.enum(['all','mention','comment','comment_reply','assignment']);
const states=z.enum(['all','unread','read']);
export type InboxItem={_id:string;_creationTime:number;kind:'mention'|'comment'|'comment_reply'|'assignment';documentId:string;threadRowId:string|null;actorName:string|null;preview:string;readAt:number|null};
export type InboxPage={items:InboxItem[];nextCursor:string|null;unreadCount:number};
const readable=`WITH readable AS (SELECT d.id FROM sv_documents d LEFT JOIN sv_projects p ON p.id=d.project_id JOIN sv_effective_memberships m ON m.workspace_id=coalesce(d.workspace_id,p.workspace_id) WHERE m.user_id=$1), items AS (
 SELECT 'comment:'||n.id AS id,n.document_id,n.thread_id,u.name AS actor,n.preview,CASE WHEN n.kind='reply' THEN 'comment_reply' ELSE n.kind END AS kind,n.read_at,n.created_at
 FROM sv_notifications n JOIN readable d ON d.id=n.document_id LEFT JOIN sv_auth_user u ON u.id=n.actor_id WHERE n.user_id=$1
 UNION ALL
 SELECT 'document:'||n.document_id||':'||n.actor_id,n.document_id,NULL,u.name,'You were mentioned in a document','mention',n.read_at,n.created_at
 FROM sv_document_mentions n JOIN readable d ON d.id=n.document_id LEFT JOIN sv_auth_user u ON u.id=n.actor_id WHERE n.user_id=$1
 )`;
export function notificationService(db:Pool) {
  return {
    async list(userId:string,raw:unknown={}):Promise<InboxPage> {
      const {cursor,kind,readState}=z.object({cursor:z.string().max(500).nullable().optional(),kind:kinds.default('all'),readState:states.default('all')}).strict().parse(raw);
      let after:{time:string;id:string}|null=null;
      if(cursor)try{after=z.object({time:z.iso.datetime({precision:6}),id:z.string().max(200)}).strict().parse(JSON.parse(cursor));}catch{throw new ApiError(400,'Invalid inbox cursor');}
      const rows=(await db.query(`${readable} SELECT *,to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS cursor_time FROM items WHERE ($2='all' OR kind=$2) AND ($3='all' OR ($3='unread' AND read_at IS NULL) OR ($3='read' AND read_at IS NOT NULL))
        AND ($4::timestamptz IS NULL OR created_at<$4 OR (created_at=$4 AND id>$5)) ORDER BY created_at DESC,id LIMIT 51`,[userId,kind,readState,after?.time??null,after?.id??null])).rows;
      const unread=(await db.query(`${readable} SELECT count(*)::int AS n FROM items WHERE read_at IS NULL`,[userId])).rows[0].n;
      const selected=rows.slice(0,50);const last=selected.at(-1);
      return {items:selected.map(row=>({_id:row.id,_creationTime:new Date(row.created_at).getTime(),kind:row.kind,documentId:row.document_id,threadRowId:row.thread_id,actorName:row.actor,preview:row.preview,readAt:row.read_at?new Date(row.read_at).getTime():null})),nextCursor:rows.length>50&&last?JSON.stringify({time:last.cursor_time,id:last.id}):null,unreadCount:unread};
    },
    async read(userId:string,raw:unknown) {
      const {ids}=z.object({ids:z.array(z.string().max(200)).max(100).nullable()}).strict().parse(raw);
      const comments:string[]=[];const mentions:{document:string;actor:string}[]=[];
      for(const id of ids??[]) {
        const parts=id.split(':');
        if(parts[0]==='comment' && parts.length===2){z.uuid().parse(parts[1]);comments.push(parts[1]);}
        else if(parts[0]==='document'&&parts.length===3){z.string().min(1).max(100).parse(parts[1]);z.string().min(1).max(100).parse(parts[2]);mentions.push({document:parts[1],actor:parts[2]});}
        else throw new ApiError(400,'Invalid notification');
      }
      await db.query('UPDATE sv_notifications SET read_at=coalesce(read_at,now()) WHERE user_id=$1 AND ($2::text[] IS NULL OR id=ANY($2))',[userId,ids===null?null:comments]);
      if(ids===null)await db.query('UPDATE sv_document_mentions SET read_at=coalesce(read_at,now()) WHERE user_id=$1',[userId]);
      else for(const mention of mentions)await db.query('UPDATE sv_document_mentions SET read_at=coalesce(read_at,now()) WHERE user_id=$1 AND document_id=$2 AND actor_id=$3',[userId,mention.document,mention.actor]);
      return {saved:true};
    },
  };
}
