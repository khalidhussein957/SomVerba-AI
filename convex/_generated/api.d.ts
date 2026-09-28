/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as academicProjects from "../academicProjects.js";
import type * as academicProjectsInternal from "../academicProjectsInternal.js";
import type * as admin from "../admin.js";
import type * as ai_aiCheck from "../ai/aiCheck.js";
import type * as ai_chat from "../ai/chat.js";
import type * as ai_chatStream from "../ai/chatStream.js";
import type * as ai_claimActions from "../ai/claimActions.js";
import type * as ai_context from "../ai/context.js";
import type * as ai_feedback from "../ai/feedback.js";
import type * as ai_fileProcess from "../ai/fileProcess.js";
import type * as ai_grammar from "../ai/grammar.js";
import type * as ai_intents from "../ai/intents.js";
import type * as ai_log from "../ai/log.js";
import type * as ai_pipeline from "../ai/pipeline.js";
import type * as ai_pricing from "../ai/pricing.js";
import type * as ai_projectActions from "../ai/projectActions.js";
import type * as ai_projectActionsParse from "../ai/projectActionsParse.js";
import type * as ai_prompts from "../ai/prompts.js";
import type * as ai_providerErrors from "../ai/providerErrors.js";
import type * as ai_providerStreams from "../ai/providerStreams.js";
import type * as ai_providers from "../ai/providers.js";
import type * as ai_quota from "../ai/quota.js";
import type * as ai_research from "../ai/research.js";
import type * as ai_rewrite from "../ai/rewrite.js";
import type * as ai_stream from "../ai/stream.js";
import type * as ai_tools from "../ai/tools.js";
import type * as aiContext from "../aiContext.js";
import type * as assignments from "../assignments.js";
import type * as auth from "../auth.js";
import type * as billing from "../billing.js";
import type * as billing_events from "../billing/events.js";
import type * as billing_provider from "../billing/provider.js";
import type * as billing_providers_snap from "../billing/providers/snap.js";
import type * as billing_resourceQuota from "../billing/resourceQuota.js";
import type * as billing_webhook from "../billing/webhook.js";
import type * as chat from "../chat.js";
import type * as citationFormatters from "../citationFormatters.js";
import type * as citationImport from "../citationImport.js";
import type * as citations from "../citations.js";
import type * as claims from "../claims.js";
import type * as collab from "../collab.js";
import type * as comments from "../comments.js";
import type * as credits from "../credits.js";
import type * as crons from "../crons.js";
import type * as documents from "../documents.js";
import type * as editorImages from "../editorImages.js";
import type * as evidence from "../evidence.js";
import type * as exportDocx from "../exportDocx.js";
import type * as extension from "../extension.js";
import type * as files from "../files.js";
import type * as http from "../http.js";
import type * as importDocx from "../importDocx.js";
import type * as importDocxUpload from "../importDocxUpload.js";
import type * as institutionalAnalytics from "../institutionalAnalytics.js";
import type * as mentionRefs from "../mentionRefs.js";
import type * as notifications from "../notifications.js";
import type * as organizations from "../organizations.js";
import type * as otp_ResendOTPEmailVerification from "../otp/ResendOTPEmailVerification.js";
import type * as otp_ResendOTPPasswordReset from "../otp/ResendOTPPasswordReset.js";
import type * as outlines from "../outlines.js";
import type * as plans from "../plans.js";
import type * as presence from "../presence.js";
import type * as privacy from "../privacy.js";
import type * as projectReviews from "../projectReviews.js";
import type * as rateLimiter from "../rateLimiter.js";
import type * as researchSources from "../researchSources.js";
import type * as teamAnalytics from "../teamAnalytics.js";
import type * as users from "../users.js";
import type * as versions from "../versions.js";
import type * as workspaceBilling from "../workspaceBilling.js";
import type * as workspaceInvitations from "../workspaceInvitations.js";
import type * as workspaces from "../workspaces.js";
import type * as writingProfile from "../writingProfile.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  academicProjects: typeof academicProjects;
  academicProjectsInternal: typeof academicProjectsInternal;
  admin: typeof admin;
  "ai/aiCheck": typeof ai_aiCheck;
  "ai/chat": typeof ai_chat;
  "ai/chatStream": typeof ai_chatStream;
  "ai/claimActions": typeof ai_claimActions;
  "ai/context": typeof ai_context;
  "ai/feedback": typeof ai_feedback;
  "ai/fileProcess": typeof ai_fileProcess;
  "ai/grammar": typeof ai_grammar;
  "ai/intents": typeof ai_intents;
  "ai/log": typeof ai_log;
  "ai/pipeline": typeof ai_pipeline;
  "ai/pricing": typeof ai_pricing;
  "ai/projectActions": typeof ai_projectActions;
  "ai/projectActionsParse": typeof ai_projectActionsParse;
  "ai/prompts": typeof ai_prompts;
  "ai/providerErrors": typeof ai_providerErrors;
  "ai/providerStreams": typeof ai_providerStreams;
  "ai/providers": typeof ai_providers;
  "ai/quota": typeof ai_quota;
  "ai/research": typeof ai_research;
  "ai/rewrite": typeof ai_rewrite;
  "ai/stream": typeof ai_stream;
  "ai/tools": typeof ai_tools;
  aiContext: typeof aiContext;
  assignments: typeof assignments;
  auth: typeof auth;
  billing: typeof billing;
  "billing/events": typeof billing_events;
  "billing/provider": typeof billing_provider;
  "billing/providers/snap": typeof billing_providers_snap;
  "billing/resourceQuota": typeof billing_resourceQuota;
  "billing/webhook": typeof billing_webhook;
  chat: typeof chat;
  citationFormatters: typeof citationFormatters;
  citationImport: typeof citationImport;
  citations: typeof citations;
  claims: typeof claims;
  collab: typeof collab;
  comments: typeof comments;
  credits: typeof credits;
  crons: typeof crons;
  documents: typeof documents;
  editorImages: typeof editorImages;
  evidence: typeof evidence;
  exportDocx: typeof exportDocx;
  extension: typeof extension;
  files: typeof files;
  http: typeof http;
  importDocx: typeof importDocx;
  importDocxUpload: typeof importDocxUpload;
  institutionalAnalytics: typeof institutionalAnalytics;
  mentionRefs: typeof mentionRefs;
  notifications: typeof notifications;
  organizations: typeof organizations;
  "otp/ResendOTPEmailVerification": typeof otp_ResendOTPEmailVerification;
  "otp/ResendOTPPasswordReset": typeof otp_ResendOTPPasswordReset;
  outlines: typeof outlines;
  plans: typeof plans;
  presence: typeof presence;
  privacy: typeof privacy;
  projectReviews: typeof projectReviews;
  rateLimiter: typeof rateLimiter;
  researchSources: typeof researchSources;
  teamAnalytics: typeof teamAnalytics;
  users: typeof users;
  versions: typeof versions;
  workspaceBilling: typeof workspaceBilling;
  workspaceInvitations: typeof workspaceInvitations;
  workspaces: typeof workspaces;
  writingProfile: typeof writingProfile;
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
  prosemirrorSync: import("@convex-dev/prosemirror-sync/_generated/component.js").ComponentApi<"prosemirrorSync">;
  presence: import("@convex-dev/presence/_generated/component.js").ComponentApi<"presence">;
};
