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

describe("extension.userForExtensionToken", () => {
  test("returns null for an unknown token", async () => {
    const t = setupTest();
    const result = await t.mutation(api.extension.userForExtensionToken, {
      token: "does-not-exist",
    });
    expect(result).toBeNull();
  });

  test("returns null for an expired token even if it exists", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", { email: "expired@example.com" });
    });

    const asUser = t.withIdentity({ subject: userId, issuer: "test" });
    const { token } = await asUser.mutation(
      api.extension.mintForCurrentUser,
      {},
    );

    await t.run(async (ctx) => {
      const row = await ctx.db.query("extensionTokens").first();
      await ctx.db.patch(row!._id, { expiresAt: Date.now() - 1 });
    });
    const result = await t.mutation(api.extension.userForExtensionToken, {
      token,
    });
    expect(result).toBeNull();
  });
});

describe("extension.purgeExpired", () => {
  test("deletes expired tokens and keeps live ones", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", { email: "purge@example.com" });
    });
    await t.run(async (ctx) => {
      await ctx.db.insert("extensionTokens", {
        userId,
        tokenHash: "old",
        expiresAt: Date.now() - 1000,
      });
      await ctx.db.insert("extensionTokens", {
        userId,
        tokenHash: "live",
        expiresAt: Date.now() + 60_000,
      });
    });
    await t.mutation(internal.extension.purgeExpired, {});
    const rows = await t.run(async (ctx) =>
      ctx.db.query("extensionTokens").collect(),
    );
    expect(rows.map((r) => r.tokenHash)).toEqual(["live"]);
  });
});

describe("extension.mintForCurrentUser", () => {
  test("requires authentication", async () => {
    const t = setupTest();
    await expect(
      t.mutation(api.extension.mintForCurrentUser, {}),
    ).rejects.toThrow(/Not authenticated/);
  });

  test("round-trip: mint then look up returns the user", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", {
        email: "u@example.com",
        name: "Test User",
      });
    });

    const asUser = t.withIdentity({ subject: userId, issuer: "test" });
    const { token, expiresAt } = await asUser.mutation(
      api.extension.mintForCurrentUser,
      {},
    );
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(expiresAt).toBeGreaterThan(Date.now());

    const lookup = await t.mutation(api.extension.userForExtensionToken, {
      token,
    });
    expect(lookup).toMatchObject({
      _id: userId,
      email: "u@example.com",
      name: "Test User",
    });
  });

  test("stores the hash, not the plaintext token", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", { email: "hash@example.com" });
    });
    const asUser = t.withIdentity({ subject: userId, issuer: "test" });
    const { token } = await asUser.mutation(
      api.extension.mintForCurrentUser,
      {},
    );

    const rows = await t.run(async (ctx) => {
      return await ctx.db.query("extensionTokens").collect();
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).not.toBe(token);
    expect(rows[0].tokenHash).toMatch(/^[a-f0-9]{64}$/);
  });
});

describe("extension.revokeToken", () => {
  test("removes a token so subsequent lookups return null", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", { email: "revoke@example.com" });
    });
    const asUser = t.withIdentity({ subject: userId, issuer: "test" });
    const { token } = await asUser.mutation(
      api.extension.mintForCurrentUser,
      {},
    );

    await t.mutation(api.extension.revokeToken, { token });

    const result = await t.mutation(api.extension.userForExtensionToken, {
      token,
    });
    expect(result).toBeNull();
  });
});

describe("extension.revokeAllForCurrentUser", () => {
  test("deletes every extension token belonging to the caller", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", { email: "revokeall@example.com" });
    });
    const asUser = t.withIdentity({ subject: userId, issuer: "test" });

    const tokens = await Promise.all([
      asUser.mutation(api.extension.mintForCurrentUser, {}),
      asUser.mutation(api.extension.mintForCurrentUser, {}),
      asUser.mutation(api.extension.mintForCurrentUser, {}),
    ]);

    const { revoked } = await asUser.mutation(
      api.extension.revokeAllForCurrentUser,
      {},
    );
    expect(revoked).toBe(3);

    for (const { token } of tokens) {
      const result = await t.mutation(api.extension.userForExtensionToken, {
        token,
      });
      expect(result).toBeNull();
    }
  });

  test("returns 0 revoked when caller is not authenticated", async () => {
    const t = setupTest();
    const { revoked } = await t.mutation(
      api.extension.revokeAllForCurrentUser,
      {},
    );
    expect(revoked).toBe(0);
  });
});
