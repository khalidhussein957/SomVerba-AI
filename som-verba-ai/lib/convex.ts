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

export async function fetchUserForToken(
  token: string
): Promise<ExtensionUser | null> {
  return convex.query(userForExtensionToken, { token, now: Date.now() })
}

export async function revokeExtensionToken(token: string): Promise<void> {
  await convex.mutation(revokeTokenRef, { token })
}
