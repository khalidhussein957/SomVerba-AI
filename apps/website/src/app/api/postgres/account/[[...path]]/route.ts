import { serverEnvironment } from "../../../../../../../../shared/server-environment";
import { postgresAuth } from "@/server/postgres/auth";
import { ApiError, database } from "@/server/postgres/db";
import { jsonBody, response } from "@/server/postgres/http";
import { accountService } from "@/server/postgres/account";

export const runtime = "nodejs";

async function handle(
  request: Request,
  context: { params: Promise<{ path?: string[] }> },
) {
  return response(async () => {
    const session = await postgresAuth().api.getSession({
      headers: request.headers,
    });

    if (!session?.user.emailVerified)
      throw new ApiError(401, "Verified account required");

    const service = accountService(database()),
      user = session.user.id,
      path = (await context.params).path?.join("/") ?? "";

    if (request.method === "GET") {
      if (!path) return service.profile(user);
      if (path === "writing") return service.writing(user);
      if (path === "preamble") return service.preamble(user);
      if (path === "export") return service.exportData(user);
    } else {
      const body = await jsonBody(request, serverEnvironment().NEON_AUTH_URL!);
      if (!path) return service.update(user, body);
      if (path === "writing") return service.saveWriting(user, body);
      if (path === "delete") return service.remove(user, body);
    }
    throw new ApiError(404, "Not found");
  });
}
export const GET = handle;
export const POST = handle;
