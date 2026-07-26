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
});
