import {serverEnvironment} from '../../../../../../../shared/server-environment';
import { postgresAuth } from "@/server/postgres/auth";
import { ApiError, database } from "@/server/postgres/db";
import { jsonBody, response } from "@/server/postgres/http";
import { projectService } from "@/server/postgres/projects";
import { defenceService } from "@/server/postgres/defence";
import { documentService } from "@/server/postgres/documents";
import { documentHistory } from "@/server/postgres/document-history";
import { discussionService } from "@/server/postgres/discussions";
import { workspaceService } from "@/server/postgres/workspaces";
import { researchService } from '@/server/postgres/research';
export const runtime = "nodejs";

async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return response(async () => {
    const session = await postgresAuth().api.getSession({ headers: request.headers });
    if (!session?.user.emailVerified) throw new ApiError(401, "Sign in with a verified account");
    const userId = session.user.id;
    const path = (await context.params).path;
    const service = projectService(database());
    const defence = defenceService(database());
    const discussions=discussionService(database());
    const workspaces=workspaceService(database());
    if(path[0]==='workspaces') {
      if(path.length>=3 && path[2]==='sources') {
        const research=researchService(database());
        const url=new URL(request.url);
        if(request.method==='GET') {
          if(path.length===3)return research.list(userId,path[1],url.searchParams.get('cursor'));
          if(path.length===4 && path[3]==='citations')return research.citations(userId,path[1],url.searchParams.get('style')??'apa',url.searchParams.get('cursor'));
        } else {
          const body=await jsonBody(request,serverEnvironment().NEON_AUTH_URL!);
          if(path.length===3)return research.save(userId,path[1],body);
          if(path.length===4 && path[3]==='search')return research.search(userId,path[1],body);
          if(path.length===5 && path[4]==='remove')return research.remove(userId,path[1],path[3]);
        }
        throw new ApiError(404,'Not found');
      }
      if(request.method==='GET') {
        if(path.length===1)return workspaces.list(userId);
        if(path.length===2 && path[1]==='invitations')return workspaces.invitations(userId);
        if(path.length===3 && path[2]==='members')return workspaces.members(userId,path[1]);
      } else {
        const body=await jsonBody(request,serverEnvironment().NEON_AUTH_URL!);
        if(path.length===1)return workspaces.create(userId,body);
        if(path.length===2 && path[1]==='personal')return workspaces.personal(userId);
        if(path.length===3 && path[1]==='invitations')return workspaces.respond(userId,path[2],body);
        if(path.length===3 && path[2]==='rename')return workspaces.rename(userId,path[1],body);
        if(path.length===3 && path[2]==='members')return workspaces.member(userId,path[1],body);
        if(path.length===3 && path[2]==='invite')return workspaces.invite(userId,path[1],body);
      }
      throw new ApiError(404,'Not found');
    }
    if(path.length===1 && path[0]==="notifications") {
      if(request.method==="GET")return discussions.inbox(userId,new URL(request.url).searchParams.get("cursor"));
      if(request.method==="POST")return discussions.markRead(userId,await jsonBody(request,serverEnvironment().NEON_AUTH_URL!));
    }
    if (path[0] === "documents") {
      const documents = documentService(database());
      const history = documentHistory(database());
      if (request.method === "GET") {
        if(path.length===3 && path[2]==="comments")return discussions.list(userId,path[1],new URL(request.url).searchParams.get("cursor"));
        if(path.length===4 && path[2]==="comments")return discussions.messages(userId,path[1],path[3],new URL(request.url).searchParams.get("cursor"));
        if(path.length===3 && path[2]==="people")return discussions.people(userId,path[1]);
        if (path.length === 3 && path[2] === "members") return documents.members(userId,path[1],new URL(request.url).searchParams.get("cursor"));
        if (path.length === 3 && path[2] === "versions") return history.list(userId,path[1],new URL(request.url).searchParams.get("cursor"));
        if (path.length === 4 && path[2] === "versions") return history.get(userId,path[1],path[3]);
        if (path.length === 1) return documents.list(userId,new URL(request.url).searchParams.get("cursor"));
        if (path.length === 2) return documents.get(userId,path[1]);
        if (path.length === 3 && path[2] === "document") return service.snapshot(userId,path[1]);
        if (path.length === 3 && path[2] === "steps") return service.changes(userId,path[1],Number(new URL(request.url).searchParams.get("version")));
        if (path.length === 3 && path[2] === "cursors") return service.cursors(userId,path[1]);
      } else if (request.method === "POST") {
        const body = await jsonBody(request,serverEnvironment().NEON_AUTH_URL!);
        if(path.length===3 && path[2]==="comments")return discussions.write(userId,path[1],body);
        if (path.length === 3 && path[2] === "members") return documents.updateMember(userId,path[1],body);
        if (path.length === 3 && path[2] === "versions") return history.save(userId,path[1],body);
        if (path.length === 5 && path[2] === "versions" && path[4] === "restore") return history.restore(userId,path[1],path[3],body);
        if (path.length === 1) return documents.create(userId,body);
        if (path.length === 3 && path[2] === "rename") return documents.rename(userId,path[1],body);
        if (path.length === 3 && path[2] === "share") return documents.share(userId,path[1],body);
        if (path.length === 3 && path[2] === "steps") return service.submit(userId,path[1],body);
        if (path.length === 3 && path[2] === "cursors") return service.cursor(userId,path[1],body);
      }
      throw new ApiError(404,"Not found");
    }
    if (path[0] !== "projects") throw new ApiError(404, "Not found");
    if (request.method === "GET") {
      if (path.length === 4 && path[2] === "reports") return defence.report(userId, path[1], path[3]);
      if (path.length === 1) return service.list(userId);
      if (path.length === 2) return service.get(userId, path[1]);
      if (path.length === 3 && path[2] === "defence") return defence.get(userId, path[1]);
      if (path.length === 3 && path[2] === "document") return service.snapshot(userId, path[1]);
      if (path.length === 3 && path[2] === "steps") return service.changes(userId, path[1], Number(new URL(request.url).searchParams.get("version")));
      if (path.length === 3 && path[2] === "cursors") return service.cursors(userId, path[1]);
    } else if (request.method === "POST") {
      const body = await jsonBody(request, serverEnvironment().NEON_AUTH_URL!);
      if (path.length === 1) return service.create(userId, body);
      if (path.length === 3) {
        if (path[2] === "confirm-plan") return defence.confirm(userId, path[1], body);
        if (path[2] === "chapter") return defence.saveChapter(userId, path[1], body);
        if (path[2] === "approve-chapter") return defence.approve(userId, path[1], body);
        if (path[2] === "reports") return defence.uploadReport(userId, path[1], body);
        if (path[2] === "evidence") return defence.recordEvidence(userId, path[1], body);
        if (path[2] === "prepare-book") return defence.prepare(userId, path[1], body);
      }
      if (path.length === 3 && path[2] === "draft") return service.saveDraft(userId, path[1], body);
      if (path.length === 3 && path[2] === "steps") return service.submit(userId, path[1], body);
      if (path.length === 3 && path[2] === "cursors") return service.cursor(userId, path[1], body);
      if (path.length === 3 && path[2] === "share") return service.share(userId, path[1], body);
    }
    throw new ApiError(404, "Not found");
  });
}
export const GET = handle;
export const POST = handle;
