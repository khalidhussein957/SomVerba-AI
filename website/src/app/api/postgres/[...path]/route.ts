import { postgresAuth } from "@/server/postgres/auth";
import { ApiError, database } from "@/server/postgres/db";
import { jsonBody, response } from "@/server/postgres/http";
import { projectService } from "@/server/postgres/projects";
import { defenceService } from "@/server/postgres/defence";
export const runtime = "nodejs";

async function handle(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return response(async () => {
    if (process.env.NEON_MIGRATION_ENABLED !== "true") throw new ApiError(503, "Migration workspace unavailable");
    const session = await postgresAuth().api.getSession({ headers: request.headers });
    if (!session?.user.emailVerified) throw new ApiError(401, "Sign in with a verified account");
    const userId = session.user.id;
    const path = (await context.params).path;
    const service = projectService(database());
    const defence = defenceService(database());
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
      const body = await jsonBody(request, process.env.NEON_AUTH_URL!);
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
