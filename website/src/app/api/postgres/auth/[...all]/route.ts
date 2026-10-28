import { postgresAuth } from "@/server/postgres/auth";
export const runtime = "nodejs";
export async function GET(request: Request) {
  return postgresAuth().handler(request);
}
export const POST = GET;
