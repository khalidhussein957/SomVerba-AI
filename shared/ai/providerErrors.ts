/**
 * Provider-error classification lifted out of `providers.ts` so files
 * that don't touch the Node SDKs (including streaming route handlers)
 * can share the same taxonomy without pulling in
 * the SDK imports transitively.
 */

export type ProviderFailureKind =
  | "configuration"
  | "credit"
  | "auth"
  | "rate"
  | "context"
  | "timeout"
  | "upstream"
  | "unknown";

export function classifyProviderError(err: unknown): ProviderFailureKind {
  if (err instanceof MissingProviderKeyError) return "configuration";
  const status =
    (typeof err === "object" && err && "status" in err
      ? Number((err as { status?: unknown }).status)
      : NaN) || 0;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    status === 402 ||
    msg.includes("insufficient") ||
    msg.includes("credits") ||
    msg.includes("payment required") ||
    msg.includes("balance")
  )
    return "credit";
  if (status === 401 || status === 403 || msg.includes("api key"))
    return "auth";
  if (status === 429 || msg.includes("rate limit") || msg.includes("too many"))
    return "rate";
  if (msg.includes("context length") || msg.includes("too long"))
    return "context";
  if (
    (err instanceof Error && err.name === "TimeoutError") ||
    msg.includes("timed out") ||
    msg.includes("timeout")
  )
    return "timeout";
  if (status >= 500 || msg.includes("fetch failed"))
    return "upstream";
  return "unknown";
}

export function friendlyErrorMessage(kind: ProviderFailureKind): string {
  switch (kind) {
    case "configuration":
      return "AI writing is not configured yet. Ask your administrator to add an AI provider key, then try again.";
    case "credit":
      return "AI credits are exhausted on this deployment. An admin needs to top up the provider account.";
    case "auth":
      return "The AI provider rejected its API key. An admin needs to fix the deployment credentials.";
    case "timeout":
      return "The AI provider took too long to respond. Try again in a moment.";
    case "upstream":
      return "The AI provider is having issues. Try again in a moment.";
    case "rate":
      return "You're going a bit fast. Try that again in a few seconds.";
    case "context":
      return "That text is too long for the current model. Try selecting a shorter passage.";
    default:
      return "AI action failed. Please try again.";
  }
}

export class MissingProviderKeyError extends Error {}
