import { ConvexHttpClient } from "convex/browser"
import {
  makeFunctionReference,
  type FunctionReference
} from "convex/server"

import { CONVEX_URL } from "./config"

export const convex = new ConvexHttpClient(CONVEX_URL)

export type ExtensionUser = {
  _id: string
  name: string | null
  email: string | null
}

const userForExtensionToken = makeFunctionReference<
  "query",
  { token: string; now: number },
  ExtensionUser | null
>("extension:userForExtensionToken") as unknown as FunctionReference<
  "query",
  "public",
  { token: string; now: number },
  ExtensionUser | null
>

const revokeTokenRef = makeFunctionReference<
  "mutation",
  { token: string },
  null
>("extension:revokeToken") as unknown as FunctionReference<
  "mutation",
  "public",
  { token: string },
  null
>

export type RewriteIntent =
  | "improve"
  | "rewrite"
  | "fix"
  | "shorten"
  | "expand"
  | "tone"
  | "ask"

export type RewriteResult = {
  text: string
  inputTokens: number
  outputTokens: number
  model: string
  latencyMs: number
}

const rewriteRef = makeFunctionReference<
  "action",
  {
    text: string
    intent: RewriteIntent
    hint?: string
    extensionToken?: string
  },
  RewriteResult
>("ai/rewrite:run") as unknown as FunctionReference<
  "action",
  "public",
  {
    text: string
    intent: RewriteIntent
    hint?: string
    extensionToken?: string
  },
  RewriteResult
>

export async function fetchUserForToken(
  token: string
): Promise<ExtensionUser | null> {
  return convex.query(userForExtensionToken, { token, now: Date.now() })
}

export async function revokeExtensionToken(token: string): Promise<void> {
  await convex.mutation(revokeTokenRef, { token })
}

export async function runRewrite(args: {
  token: string
  text: string
  intent: RewriteIntent
  hint?: string
}): Promise<RewriteResult> {
  return convex.action(rewriteRef, {
    text: args.text,
    intent: args.intent,
    hint: args.hint,
    extensionToken: args.token
  })
}
