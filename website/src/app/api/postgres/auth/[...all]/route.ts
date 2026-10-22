import { postgresAuth } from "@/server/postgres/auth";
export const runtime = "nodejs";
export async function GET(request: Request) {
  if (process.env.NEON_MIGRATION_ENABLED !== "true") return new Response("Migration workspace unavailable", { status: 503 });
  return postgresAuth().handler(request);
}
export const POST = GET;
