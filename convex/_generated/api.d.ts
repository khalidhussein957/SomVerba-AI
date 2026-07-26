/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as ai_log from "../ai/log.js";
import type * as ai_providers from "../ai/providers.js";
import type * as ai_rewrite from "../ai/rewrite.js";
import type * as auth from "../auth.js";
import type * as extension from "../extension.js";
import type * as http from "../http.js";
import type * as otp_ResendOTPEmailVerification from "../otp/ResendOTPEmailVerification.js";
import type * as otp_ResendOTPPasswordReset from "../otp/ResendOTPPasswordReset.js";
import type * as rateLimiter from "../rateLimiter.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  "ai/log": typeof ai_log;
  "ai/providers": typeof ai_providers;
  "ai/rewrite": typeof ai_rewrite;
  auth: typeof auth;
  extension: typeof extension;
  http: typeof http;
  "otp/ResendOTPEmailVerification": typeof otp_ResendOTPEmailVerification;
  "otp/ResendOTPPasswordReset": typeof otp_ResendOTPPasswordReset;
  rateLimiter: typeof rateLimiter;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {
  rateLimiter: import("@convex-dev/rate-limiter/_generated/component.js").ComponentApi<"rateLimiter">;
};
