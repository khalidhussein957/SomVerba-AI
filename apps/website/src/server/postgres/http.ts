import { ZodError } from "zod";
import { ApiError } from "./db";

export async function jsonBody(request: Request, allowedOrigin: string) {
  if (request.headers.get("origin") !== new URL(allowedOrigin).origin) throw new ApiError(403, "Invalid request origin");
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new ApiError(415, "JSON body required");
  const text = await boundedText(request, 2_000_000);
  try { return JSON.parse(text) as unknown; } catch { throw new ApiError(400, "Invalid JSON"); }
}
export async function boundedText(request: Request, maxBytes: number) {
  if (Number(request.headers.get("content-length")) > maxBytes) {
    void request.body?.cancel().catch(() => {});
    throw new ApiError(413, "Request is too large");
  }
  const reader = request.body?.getReader();
  const decoder = new TextDecoder();
  let text = "", size = 0;
  if (reader) try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        // Cancellation must not delay rejection or turn a 413 into a 500.
        void reader.cancel().catch(() => {});
        throw new ApiError(413, "Request is too large");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    text += decoder.decode();
  } finally { reader.releaseLock(); }
  return text;
}
export async function response(work: () => Promise<unknown>) {
  try { return Response.json(await work(), { headers: { "Cache-Control": "no-store" } }); }
  catch (error) {
    const status = error instanceof ApiError ? error.status : error instanceof ZodError ? 400 : 500;
    const message = error instanceof ApiError ? error.message : status === 400 ? "Invalid request" : "Request failed";
    if (status === 500) console.error("PostgreSQL request failed", error instanceof Error ? error.name : "Unknown error");
    return Response.json({ error: message, ...(error instanceof ApiError && error.code ? {code: error.code} : {}) }, { status, headers: { "Cache-Control": "no-store" } });
  }
}
