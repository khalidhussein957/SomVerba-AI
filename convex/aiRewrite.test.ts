/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api, internal } from "./_generated/api";
import schema from "./schema";

const appModules = import.meta.glob("./**/*.ts");
const rateLimiterModules = import.meta.glob(
  "../node_modules/@convex-dev/rate-limiter/src/component/**/*.ts",
);

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  prosemirrorSync.register(t);
  return t;
}

describe("ai.rewrite.run — authorization", () => {
  test("rejects when there is no session and no extension token", async () => {
    const t = setupTest();
    await expect(
      t.action(api.ai.rewrite.run, {
        text: "hello",
        intent: "improve",
      }),
    ).rejects.toThrow(/Not authenticated/);
  });

  test("rejects when the extension token is unknown", async () => {
    const t = setupTest();
    await expect(
      t.action(api.ai.rewrite.run, {
        text: "hello",
        intent: "improve",
        extensionToken: "definitely-not-a-real-token",
      }),
    ).rejects.toThrow(/Not authenticated/);
  });
});

describe("extension.getUserIdByToken", () => {
  test("resolves a freshly minted token to its user", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", { email: "ai@example.com" });
    });
    const asUser = t.withIdentity({ subject: userId, issuer: "test" });
    const { token } = await asUser.mutation(
      api.extension.mintForCurrentUser,
      {},
    );

    const resolved = await t.query(internal.extension.getUserIdByToken, {
      token,
      now: Date.now(),
    });
    expect(resolved).toBe(userId);
  });

  test("returns null for expired tokens", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", { email: "expired-ai@example.com" });
    });
    const asUser = t.withIdentity({ subject: userId, issuer: "test" });
    const { token } = await asUser.mutation(
      api.extension.mintForCurrentUser,
      {},
    );
    const farFuture = Date.now() + 1000 * 60 * 60 * 24 * 365;

    const resolved = await t.query(internal.extension.getUserIdByToken, {
      token,
      now: farFuture,
    });
    expect(resolved).toBeNull();
  });
});
