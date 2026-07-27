import { MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "./_generated/api";

export const rateLimiter = new RateLimiter(components.rateLimiter, {
  mintExtensionToken: {
    kind: "token bucket",
    rate: 5,
    period: 10 * MINUTE,
    capacity: 5,
  },
  aiAction: {
    kind: "token bucket",
    rate: 30,
    period: 10 * MINUTE,
    capacity: 30,
  },
  // External research providers are keyless / free-tier. Cap
  // per-user calls so an abusive client can't burn our polite-usage
  // quota with Semantic Scholar or Crossref.
  researchSearch: {
    kind: "token bucket",
    rate: 20,
    period: 10 * MINUTE,
    capacity: 20,
  },
  // Backpressure on file uploads so a folder-drop of 50 PDFs can't
  // burn our Node action budget in one burst.
  fileUpload: {
    kind: "token bucket",
    rate: 20,
    period: 10 * MINUTE,
    capacity: 5,
  },
});
