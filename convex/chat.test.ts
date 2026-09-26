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

describe("chat conversations", () => {
  test("create + list + rename + delete", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-chat@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const id = await asAlice.mutation(api.chat.createConversation, {});
    let list = await asAlice.query(api.chat.listConversations, {});
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("New chat");
    await asAlice.mutation(api.chat.renameConversation, {
      conversationId: id,
      title: "About novellas",
    });
    list = await asAlice.query(api.chat.listConversations, {});
    expect(list[0].title).toBe("About novellas");
    await asAlice.mutation(api.chat.deleteConversation, {
      conversationId: id,
    });
    list = await asAlice.query(api.chat.listConversations, {});
    expect(list).toHaveLength(0);
  });

  test("cannot read another user's conversation", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-chat2@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-chat@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const id = await asAlice.mutation(api.chat.createConversation, {});
    await expect(
      asBob.query(api.chat.listMessages, { conversationId: id }),
    ).rejects.toThrow(/authorized/);
    await expect(
      asBob.mutation(api.chat.deleteConversation, { conversationId: id }),
    ).rejects.toThrow(/authorized/);
  });

  test("deleting a conversation cascades its messages", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-chat3@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const conversationId = await asAlice.mutation(
      api.chat.createConversation,
      {},
    );
    // Seed messages directly since appendUserMessage is internal.
    await t.run(async (ctx) => {
      await ctx.db.insert("chatMessages", {
        conversationId,
        userId: alice,
        role: "user",
        content: "hi",
      });
      await ctx.db.insert("chatMessages", {
        conversationId,
        userId: alice,
        role: "assistant",
        content: "hello",
      });
    });
    let messages = await asAlice.query(api.chat.listMessages, {
      conversationId,
    });
    expect(messages).toHaveLength(2);
    await asAlice.mutation(api.chat.deleteConversation, {
      conversationId,
    });
    const remaining = await t.run(async (ctx) =>
      ctx.db.query("chatMessages").collect(),
    );
    expect(remaining).toHaveLength(0);
  });
});

test("listMessagesForAction returns the newest 20 turns, oldest-first", async () => {
  const t = setupTest();
  const alice = await t.run(async (ctx) =>
    ctx.db.insert("users", { email: "alice-hist@example.com" }),
  );
  const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
  const conversationId = await asAlice.mutation(api.chat.createConversation, {});
  for (let i = 0; i < 25; i++) {
    await t.mutation(internal.chat.appendUserMessage, {
      conversationId,
      userId: alice,
      content: `m${i}`,
    });
  }
  const history = await t.query(internal.chat.listMessagesForAction, {
    conversationId,
    userId: alice,
  });
  expect(history.map((m) => m.content)).toEqual(
    Array.from({ length: 20 }, (_, i) => `m${i + 5}`),
  );
});
