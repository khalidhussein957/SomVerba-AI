/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api } from "./_generated/api";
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

describe("users.currentUser", () => {
  test("returns null when the caller is not signed in", async () => {
    const t = setupTest();
    const result = await t.query(api.users.currentUser, {});
    expect(result).toBeNull();
  });

  test("returns the identified user's public fields when signed in", async () => {
    const t = setupTest();
    const userId = await t.run(async (ctx) => {
      return await ctx.db.insert("users", {
        email: "me@example.com",
        name: "Signed In",
      });
    });
    const asUser = t.withIdentity({ subject: userId, issuer: "test" });
    const result = await asUser.query(api.users.currentUser, {});
    expect(result).toEqual({
      _id: userId,
      email: "me@example.com",
      name: "Signed In",
      image: null,
      phone: null,
    });
  });
});
