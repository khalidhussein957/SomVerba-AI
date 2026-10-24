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

const firstPage = { numItems: 10, cursor: null };

function setupTest() {
  const t = convexTest(schema, appModules);
  t.registerComponent("rateLimiter", rateLimiterSchema, rateLimiterModules);
  prosemirrorSync.register(t);
  return t;
}

describe("chat conversations", () => {
  test("stream request IDs round trip without merging identical or legacy replies", async () => {
    const t = setupTest();
    const userId = await t.run(ctx => ctx.db.insert("users", { email: "request-ids@example.test" }));
    const user = t.withIdentity({ subject: userId, issuer: "test" });
    const conversationId = await user.mutation(api.chat.createConversation, {});
    for (const requestId of [undefined, "first-run", "second-run"]) {
      await t.mutation(internal.chat.appendAssistantMessage, {
        conversationId, userId, content: "Same answer", model: "test", inputTokens: 1, outputTokens: 1,
        ...(requestId ? { requestId } : {}),
      });
    }
    const { page } = await user.query(api.chat.listMessages, { conversationId, paginationOpts: firstPage });
    expect(page).toHaveLength(3);
    expect(new Set(page.map(message => message._id)).size).toBe(3);
    expect(page.map(message => message.requestId)).toEqual(expect.arrayContaining([undefined, "first-run", "second-run"]));
    expect(page.every(message => message.content === "Same answer")).toBe(true);
  });

  test("create + list + rename + delete", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-chat@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const id = await asAlice.mutation(api.chat.createConversation, {});
    const listAll = async () =>
      (await asAlice.query(api.chat.listConversations, { paginationOpts: firstPage }))
        .page;
    let list = await listAll();
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe("New chat");
    await asAlice.mutation(api.chat.renameConversation, {
      conversationId: id,
      title: "About novellas",
    });
    list = await listAll();
    expect(list[0].title).toBe("About novellas");
    await asAlice.mutation(api.chat.deleteConversation, {
      conversationId: id,
    });
    list = await listAll();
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
      asBob.query(api.chat.listMessages, {
        conversationId: id,
        paginationOpts: firstPage,
      }),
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
    // Newest first: the chat pane reverses for display.
    const messages = await asAlice.query(api.chat.listMessages, {
      conversationId,
      paginationOpts: firstPage,
    });
    expect(messages.page.map((m) => m.content)).toEqual(["hello", "hi"]);
    await asAlice.mutation(api.chat.deleteConversation, {
      conversationId,
    });
    const remaining = await t.run(async (ctx) =>
      ctx.db.query("chatMessages").collect(),
    );
    expect(remaining).toHaveLength(0);
  });

  test("listConversations pages newest first with a continuation cursor", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-page@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await t.run(async (ctx) => {
      for (let i = 0; i < 5; i++) {
        await ctx.db.insert("conversations", {
          userId: alice,
          title: `c${i}`,
          updatedAt: i,
        });
      }
    });
    const first = await asAlice.query(api.chat.listConversations, {
      paginationOpts: { numItems: 3, cursor: null },
    });
    expect(first.page.map((c) => c.title)).toEqual(["c4", "c3", "c2"]);
    expect(first.isDone).toBe(false);
    const second = await asAlice.query(api.chat.listConversations, {
      paginationOpts: { numItems: 3, cursor: first.continueCursor },
    });
    expect(second.page.map((c) => c.title)).toEqual(["c1", "c0"]);
    expect(second.isDone).toBe(true);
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
