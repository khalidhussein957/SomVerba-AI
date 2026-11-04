export const WORD_REQUEST_TIMEOUT_MS = 60_000;

export async function wordApi<T>(path: string, token: string | null, body?: unknown): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  // A timeout cannot tell us whether the server committed. Never mark it terminal.
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new WordApiError(408, "The request took too long. Please retry; your previous request may still be processing."));
      controller.abort();
    }, WORD_REQUEST_TIMEOUT_MS);
  });
  try {
    return await Promise.race([deadline, (async () => {
      const response = await fetch(`/api/postgres/extension/${path}`, {
        signal: controller.signal,
        method: body === undefined ? "GET" : "POST", credentials: "omit", cache: "no-store",
        headers: {...(token ? {Authorization: `Bearer ${token}`} : {}), ...(body === undefined ? {} : {"Content-Type": "application/json"})},
        ...(body === undefined ? {} : {body: JSON.stringify(body)}),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok) throw new WordApiError(response.status, typeof result?.error === "string" ? result.error : "The request failed. Please try again.", typeof result?.code === "string" ? result.code : undefined);
      if (!result || typeof result !== "object" || Array.isArray(result)) {
        // A successful HTTP status does not prove the response body arrived intact.
        // No terminal-failure code: the caller must retain its idempotency key.
        throw new WordApiError(response.status, "SomVerba returned an incomplete response. Please retry.");
      }
      return result as T;
    })()]);
  } finally {
    clearTimeout(timer);
  }
}
export class WordApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {super(message);}
}
