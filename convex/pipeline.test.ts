/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { ConvexError } from "convex/values";
import { afterEach, describe, expect, test, vi } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api } from "./_generated/api";
import { type AiRun, streamAiRun, type Usage } from "./ai/pipeline";
import { classifyProviderError } from "./ai/providerErrors";
import type { StreamHandle } from "./ai/providerStreams";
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

// Fake OpenRouter (the free plan's provider) SSE reply.
function sseReply(): Response {
  const frames = [
    { choices: [{ delta: { content: "Hello " } }] },
    { choices: [{ delta: { content: "world" } }] },
    { choices: [], usage: { prompt_tokens: 12, completion_tokens: 3 } },
  ];
  const body =
    frames.map((f) => `data: ${JSON.stringify(f)}\n\n`).join("") +
    "data: [DONE]\n\n";
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

async function newUser(t: ReturnType<typeof setupTest>, email: string) {
  const id = await t.run((ctx) => ctx.db.insert("users", { email }));
  return { id, as: t.withIdentity({ subject: id, issuer: "test" }) };
}

function rewrite(body: object) {
  return {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "hello wrld", intent: "fix", ...body }),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("AI pipeline (via /ai/rewrite/stream)", () => {
  test("success streams chunks, logs cost, keeps the quota slot", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => sseReply()));
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");

    const res = await alice.as.fetch("/ai/rewrite/stream", rewrite({}));
    const text = await res.text();
    expect(text).toContain('"chunk":"Hello "');
    expect(text).toContain('"done":true');

    const { logs, usage } = await t.run(async (ctx) => ({
      logs: await ctx.db.query("aiRequests").collect(),
      usage: await ctx.db.query("usage").collect(),
    }));
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      status: "success",
      feature: "fix",
      inputTokens: 12,
      outputTokens: 3,
      promptId: "rewrite.fix.v1",
    });
    expect(usage[0].smallCount).toBe(1);
  });

  test("provider failure refunds the slot and logs the error", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("upstream down", { status: 503 })),
    );
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");

    const res = await alice.as.fetch("/ai/rewrite/stream", rewrite({}));
    const text = await res.text();
    expect(text).toContain('"error"');
    expect(text).not.toContain("upstream down"); // raw error never leaks

    const { logs, usage } = await t.run(async (ctx) => ({
      logs: await ctx.db.query("aiRequests").collect(),
      usage: await ctx.db.query("usage").collect(),
    }));
    // Primary and the free-plan fallbacks all failed; each is logged.
    expect(logs.length).toBeGreaterThan(1);
    expect(logs.every((l) => l.status === "error" && l.feature === "fix")).toBe(true);
    expect(usage[0].smallCount).toBe(0);
  });

  test("an inaccessible workspace is a 404 and never touches quota", async () => {
    const fetchSpy = vi.fn(async () => sseReply());
    vi.stubGlobal("fetch", fetchSpy);
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const bob = await newUser(t, "bob@example.com");
    const aliceWs = await t.run((ctx) =>
      ctx.db.insert("workspaces", {
        name: "Alice",
        ownerUserId: alice.id,
        personal: true,
      }),
    );

    const res = await bob.as.fetch(
      "/ai/rewrite/stream",
      rewrite({ workspaceId: aliceWs }),
    );
    expect(res.status).toBe(404);
    expect(fetchSpy).not.toHaveBeenCalled();
    const usage = await t.run((ctx) => ctx.db.query("usage").collect());
    expect(usage).toHaveLength(0);
  });
});

// Convex redacts non-ConvexError messages in production, so every
// user-facing failure must arrive as a ConvexError carrying the text.
describe("AI pipeline errors reach the client as ConvexError", () => {
  async function caught(p: Promise<unknown>): Promise<unknown> {
    try {
      await p;
    } catch (err) {
      return err;
    }
    throw new Error("expected a rejection");
  }

  // 401: the OpenAI SDK retries 5xx with backoff but not auth errors.
  test("provider failure: friendly message, raw error hidden", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("secret upstream detail", { status: 401 })),
    );
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const err = await caught(
      alice.as.action(api.ai.rewrite.run, { text: "hello", intent: "fix" }),
    );
    expect(err).toBeInstanceOf(ConvexError);
    expect(typeof (err as ConvexError<string>).data).toBe("string");
    expect((err as ConvexError<string>).data).not.toContain("secret");
  });

  // Found live: every provider out of credits showed the generic
  // "AI action failed" because the exhausted-fallback wrapper, not the
  // provider's error, was classified.
  test("all providers out of credits: the credits message", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: { message: "This request requires more credits" },
            }),
            { status: 402, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const err = await caught(
      alice.as.action(api.ai.rewrite.run, { text: "hello", intent: "fix" }),
    );
    expect((err as ConvexError<string>).data).toMatch(/credits are exhausted/);
  });

  test("OpenAI's 429 'no credits remaining' is a credit failure", () => {
    const err = Object.assign(new Error("429 You have no credits remaining."), {
      status: 429,
    });
    expect(classifyProviderError(err)).toBe("credit");
  });

  test("plan limit: the quota message itself", async () => {
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const err = await caught(
      alice.as.action(api.ai.rewrite.run, {
        text: "x".repeat(200_000),
        intent: "fix",
      }),
    );
    expect(err).toBeInstanceOf(ConvexError);
    expect((err as ConvexError<string>).data).toMatch(/allows up to/);
  });
});

describe("document context follows the selection", () => {
  const para = (text: string) => ({
    type: "paragraph",
    content: [{ type: "text", text }],
  });
  const heading = (level: number, text: string) => ({
    type: "heading",
    attrs: { level },
    content: [{ type: "text", text }],
  });

  test("sends the selection's section, neighbours and project, not the doc opening", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    const fetchSpy = vi.fn(async (_url: string, _init?: RequestInit) =>
      sseReply(),
    );
    vi.stubGlobal("fetch", fetchSpy);
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const documentId = await t.run(async (ctx) => {
      const workspaceId = await ctx.db.insert("workspaces", {
        name: "Thesis",
        ownerUserId: alice.id,
        personal: true,
      });
      await ctx.db.insert("workspaceMembers", {
        workspaceId,
        userId: alice.id,
        role: "admin",
      });
      const content = {
        type: "doc",
        content: [
          heading(1, "Chapter Two"),
          para("OPENING-PARAGRAPH-FAR-AWAY " + "filler ".repeat(400)),
          heading(2, "Methods"),
          para("Paragraph before the selection."),
          para("We sampled 40 students using a survey."),
          para("Paragraph after the selection."),
        ],
      };
      const documentId = await ctx.db.insert("documents", {
        userId: alice.id,
        workspaceId,
        title: "Thesis",
        contentJson: JSON.stringify(content),
        updatedAt: 0,
      });
      await ctx.db.insert("academicProjects", {
        workspaceId,
        userId: alice.id,
        documentId,
        title: "Student wellbeing thesis",
        status: "in-progress",
        researchQuestions: ["Does sleep predict exam scores?"],
        updatedAt: 0,
      });
      return documentId;
    });

    const res = await alice.as.fetch(
      "/ai/rewrite/stream",
      rewrite({ text: "sampled 40 students", documentId }),
    );
    await res.text();

    const sent = String(fetchSpy.mock.calls[0][1]?.body);
    expect(sent).toContain("Section: Chapter Two > Methods");
    expect(sent).toContain("Paragraph before the selection.");
    expect(sent).toContain("Paragraph after the selection.");
    expect(sent).not.toContain("OPENING-PARAGRAPH-FAR-AWAY");
    // The document belongs to a project, so its requirements come along.
    expect(sent).toContain("Academic project requirements");
    expect(sent).toContain("Does sleep predict exam scores?");
  });
});

describe("streaming fallback", () => {
  test("a provider down before the first chunk falls back to the next", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubEnv("OPENAI_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.includes("openrouter.ai")
          ? new Response("down", { status: 503 })
          : sseReply(),
      ),
    );
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");

    const res = await alice.as.fetch("/ai/rewrite/stream", rewrite({}));
    const text = await res.text();
    expect(text).toContain('"done":true');
    expect(text).toContain('"model":"gpt-4o-mini"');

    const { logs, usage } = await t.run(async (ctx) => ({
      logs: await ctx.db.query("aiRequests").collect(),
      usage: await ctx.db.query("usage").collect(),
    }));
    // Free plan: the OpenRouter primary and :free fallbacks all fail
    // and are logged, then OpenAI succeeds; the slot is kept.
    const errors = logs.filter((l) => l.status === "error");
    expect(errors.length).toBeGreaterThan(1);
    expect(errors.every((l) => l.provider === "openrouter")).toBe(true);
    expect(errors.every((l) => l.errorCode === "upstream")).toBe(true);
    expect(logs.find((l) => l.status === "success")?.model).toBe("gpt-4o-mini");
    expect(usage[0].smallCount).toBe(1);
    // One request: every row shares its id; provider + code recorded.
    expect(new Set(logs.map((l) => l.requestId)).size).toBe(1);
  });

  test("a stalled provider is classified as a timeout", () => {
    const err = new Error("Provider timed out: no output after 30s");
    err.name = "TimeoutError";
    expect(classifyProviderError(err)).toBe("timeout");
  });
});

describe("suggestion feedback", () => {
  test("the requester can record outcome + rating; others can't", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => sseReply()));
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const bob = await newUser(t, "bob@example.com");

    const body = await (
      await alice.as.fetch("/ai/rewrite/stream", rewrite({}))
    ).text();
    const done = body
      .split("\n\n")
      .filter(Boolean)
      .map((f) => JSON.parse(f.replace(/^data: /, "")))
      .find((f) => f.done);
    expect(typeof done.requestId).toBe("string");

    await alice.as.mutation(api.ai.feedback.record, {
      requestId: done.requestId,
      outcome: "accepted",
    });
    await alice.as.mutation(api.ai.feedback.record, {
      requestId: done.requestId,
      rating: "up",
    });
    const row = await t.run(async (ctx) =>
      ctx.db
        .query("aiRequests")
        .withIndex("by_request", (q) => q.eq("requestId", done.requestId))
        .first(),
    );
    expect(row).toMatchObject({ outcome: "accepted", rating: "up" });

    await expect(
      bob.as.mutation(api.ai.feedback.record, {
        requestId: done.requestId,
        rating: "down",
      }),
    ).rejects.toThrow(/Request not found/);
  });
});

describe("AI_FAKE (end-to-end test backend only)", () => {
  test("answers without calling a provider, through the full pipeline", async () => {
    vi.stubEnv("AI_FAKE", "1");
    const fetchSpy = vi.fn(async () => new Response("unreachable", { status: 500 }));
    vi.stubGlobal("fetch", fetchSpy);
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");

    const text = await (
      await alice.as.fetch("/ai/rewrite/stream", rewrite({ text: "helo wrld" }))
    ).text();
    expect(text).toContain("Improved:");
    expect(text).toContain('"done":true');
    expect(fetchSpy).not.toHaveBeenCalled(); // no provider, no key needed
    const logs = await t.run((ctx) => ctx.db.query("aiRequests").collect());
    expect(logs).toMatchObject([{ status: "success" }]); // still logged
  });
});

describe("assistant tools", () => {
  // OpenRouter SSE reply carrying one piece of text.
  const reply = (content: string) =>
    new Response(
      `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n\n`,
      { status: 200, headers: { "content-type": "text/event-stream" } },
    );

  test("the model searches the user's sources, then answers from them", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    const bodies: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(String(init.body));
        return bodies.length === 1
          ? reply('{"tool": "search_sources", "args": {"query": "sleep memory"}}')
          : reply("Your Sleep study says so.");
      }),
    );
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const bob = await newUser(t, "bob@example.com");
    await t.run(async (ctx) => {
      for (const [u, title] of [
        [alice.id, "Sleep and memory study"],
        [bob.id, "Bob's private sleep memory notes"],
      ] as const) {
        const workspaceId = await ctx.db.insert("workspaces", {
          name: "ws",
          ownerUserId: u,
          personal: true,
        });
        await ctx.db.insert("workspaceMembers", { workspaceId, userId: u, role: "admin" });
        await ctx.db.insert("researchSources", {
          workspaceId,
          userId: u,
          title,
          content: "Regular sleep improves memory.",
          updatedAt: 0,
        });
      }
    });
    const conversationId = await alice.as.mutation(api.chat.createConversation, {});

    const text = await (
      await alice.as.fetch("/ai/chat/stream", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId, userMessage: "What do my sources say?" }),
      })
    ).text();

    // The tool call never reaches the client; the answer does.
    expect(text).not.toContain(String.raw`\"tool\"`);
    expect(text).toContain('"tool":"search_sources"');
    expect(text).toContain("Your Sleep study says so.");
    // Round two carries the tool result: Alice's source, never Bob's.
    expect(bodies[1]).toContain("Sleep and memory study");
    expect(bodies[1]).not.toContain("Bob's private");
    // One message, one quota slot; only the answer is saved.
    const { usage, messages } = await t.run(async (ctx) => ({
      usage: await ctx.db.query("usage").collect(),
      messages: await ctx.db.query("chatMessages").collect(),
    }));
    expect(usage[0].smallCount).toBe(1);
    expect(messages.map((m) => m.content)).toEqual([
      "What do my sources say?",
      "Your Sleep study says so.",
    ]);
  });
});

describe("chat from the extension (/ai/chat/stream with extensionToken)", () => {
  function chat(body: object) {
    return {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userMessage: "Hi there", ...body }),
    };
  }

  test("a token streams into its owner's conversation", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => sseReply()));
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const { token } = await alice.as.mutation(api.extension.mintForCurrentUser, {});

    const opened = await t.mutation(api.extension.chatConversation, { token });
    expect(opened?.messages).toEqual([]);
    const text = await (
      await t.fetch(
        "/ai/chat/stream",
        chat({ conversationId: opened!.conversationId, extensionToken: token }),
      )
    ).text();
    expect(text).toContain('"done":true');

    // Reopening returns the same conversation with both turns.
    const again = await t.mutation(api.extension.chatConversation, { token });
    expect(again?.conversationId).toBe(opened!.conversationId);
    expect(again?.messages).toEqual([
      { role: "user", content: "Hi there" },
      { role: "assistant", content: "Hello world" },
    ]);
    const conv = await t.run((ctx) => ctx.db.get(opened!.conversationId));
    expect(conv?.userId).toBe(alice.id);
    // `fresh` starts a new, empty conversation.
    const fresh = await t.mutation(api.extension.chatConversation, { token, fresh: true });
    expect(fresh?.conversationId).not.toBe(opened!.conversationId);
    expect(fresh?.messages).toEqual([]);
  });

  test("another user's conversation is rejected", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    const fetchSpy = vi.fn(async () => sseReply());
    vi.stubGlobal("fetch", fetchSpy);
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const bob = await newUser(t, "bob@example.com");
    const { token } = await alice.as.mutation(api.extension.mintForCurrentUser, {});
    const bobsConversation = await bob.as.mutation(api.chat.createConversation, {});

    const res = await t.fetch(
      "/ai/chat/stream",
      chat({ conversationId: bobsConversation, extensionToken: token }),
    );
    expect(res.status).toBe(400);
    expect(fetchSpy).not.toHaveBeenCalled();
    const messages = await t.run((ctx) => ctx.db.query("chatMessages").collect());
    expect(messages).toEqual([]);
  });

  test("an invalid token is rejected", async () => {
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const conversationId = await alice.as.mutation(api.chat.createConversation, {});

    expect(await t.mutation(api.extension.chatConversation, { token: "nope" })).toBeNull();
    const res = await t.fetch("/ai/chat/stream", chat({ conversationId, extensionToken: "nope" }));
    expect(res.status).toBe(401);
    // A bad token doesn't fall back to the session user either.
    const asAlice = await alice.as.fetch(
      "/ai/chat/stream",
      chat({ conversationId, extensionToken: "nope" }),
    );
    expect(asAlice.status).toBe(401);
  });
});

test("the extension floater streams a rewrite with its token", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubGlobal("fetch", vi.fn(async () => sseReply()));
  const t = setupTest();
  const alice = await newUser(t, "alice@example.com");
  const { token } = await alice.as.mutation(api.extension.mintForCurrentUser, {});

  const res = await t.fetch("/ai/rewrite/stream", rewrite({ extensionToken: token }));
  expect(await res.text()).toContain('"chunk":"Hello "');
  const bad = await t.fetch("/ai/rewrite/stream", rewrite({ extensionToken: "nope" }));
  expect(bad.status).toBe(401);
});

// Reserve -> consume/release: a failure refunds only while nothing has
// reached the user; once a chunk streamed, the run stays charged.
describe("partial output is charged", () => {
  // OpenRouter stream that sends one chunk, then drops the connection.
  function sseThenDrop(): Response {
    const enc = new TextEncoder();
    let sent = false;
    const body = new ReadableStream({
      pull(c) {
        if (sent) return c.error(new Error("connection reset"));
        sent = true;
        c.enqueue(
          enc.encode(
            `data: ${JSON.stringify({ choices: [{ delta: { content: "Hello " } }] })}\n\n`,
          ),
        );
      },
    });
    return new Response(body, {
      status: 200,
      headers: { "content-type": "text/event-stream" },
    });
  }

  const down = () => new Response("upstream down", { status: 503 });

  // Streams a rewrite; `credits` > 0 exhausts the monthly quota first
  // so the run is paid with credits.
  async function streamWith(reply: () => Response, credits = 0) {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => reply()));
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    if (credits > 0) {
      await t.run(async (ctx) => {
        const now = new Date();
        await ctx.db.insert("usage", {
          userId: alice.id,
          monthYear: `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`,
          smallCount: 1_000,
          largeCount: 0,
        });
        await ctx.db.insert("creditBalances", { userId: alice.id, balance: credits });
      });
    }
    const res = await alice.as.fetch("/ai/rewrite/stream", rewrite({}));
    const text = await res.text();
    return {
      text,
      ...(await t.run(async (ctx) => ({
        logs: await ctx.db.query("aiRequests").collect(),
        smallCount: (await ctx.db.query("usage").first())?.smallCount,
        balance: (await ctx.db.query("creditBalances").first())?.balance,
      }))),
    };
  }

  test("quota: error before the first chunk refunds the slot", async () => {
    const r = await streamWith(down);
    expect(r.text).toContain('"error"');
    expect(r.smallCount).toBe(0);
    expect(r.logs.some((l) => l.charged)).toBe(false);
  });

  test("quota: error after a chunk keeps the slot, logs it charged", async () => {
    const r = await streamWith(sseThenDrop);
    expect(r.text).toContain('"chunk":"Hello "');
    expect(r.text).toContain('"error"'); // client still gets the error frame
    expect(r.text).not.toContain('"done"');
    expect(r.smallCount).toBe(1);
    expect(r.logs).toHaveLength(1);
    expect(r.logs[0]).toMatchObject({ status: "error", charged: true });
    expect(r.logs[0].errorCode).toBeDefined();
  });

  test("credits: error before the first chunk refunds the credits", async () => {
    const r = await streamWith(down, 5);
    expect(r.balance).toBe(5);
    expect(r.smallCount).toBe(1_000);
  });

  test("credits: error after a chunk keeps the credits spent", async () => {
    const r = await streamWith(sseThenDrop, 5);
    expect(r.text).toContain('"chunk":"Hello "');
    expect(r.balance).toBe(4);
    expect(r.logs[0]).toMatchObject({ status: "error", charged: true });
  });

  test("a charged partial reply logs an estimated cost, not $0", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => sseThenDrop()));
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const model = "openrouter/google/gemini-2.5-flash-lite"; // priced
    await t.run((ctx) =>
      ctx.db.insert("plans", {
        key: "free",
        displayName: "Free",
        monthlyQuotaSmall: 5,
        monthlyQuotaLarge: 0,
        maxInputChars: 1000,
        smallThresholdChars: 500,
        smallModel: model,
        largeModel: model,
        allowedIntents: ["fix"],
      }),
    );
    await (await alice.as.fetch("/ai/rewrite/stream", rewrite({}))).text();
    const logs = await t.run((ctx) => ctx.db.query("aiRequests").collect());
    expect(logs).toHaveLength(1);
    // The failed round never reported usage: estimated from the prompt
    // and the delivered "Hello " (~chars/4).
    expect(logs[0]).toMatchObject({ model, charged: true, outputTokens: 2 });
    expect(logs[0].inputTokens).toBeGreaterThan(0);
    expect(logs[0].costMicroUsd).toBeGreaterThan(0);
  });

  test("chat: a charged partial reply is saved to the conversation", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => sseThenDrop()));
    const t = setupTest();
    const alice = await newUser(t, "alice@example.com");
    const conversationId = await alice.as.mutation(api.chat.createConversation, {});
    const text = await (
      await alice.as.fetch("/ai/chat/stream", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ conversationId, userMessage: "Hi" }),
      })
    ).text();
    expect(text).toContain('"error"');
    const messages = await t.run((ctx) => ctx.db.query("chatMessages").collect());
    expect(messages.map((m) => m.content)).toEqual(["Hi", "Hello "]);
  });

  test("non-streaming: unparseable output is refunded", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              id: "x",
              object: "chat.completion",
              created: 0,
              model: "m",
              choices: [
                {
                  index: 0,
                  message: { role: "assistant", content: "not json" },
                  finish_reason: "stop",
                },
              ],
              usage: { prompt_tokens: 5, completion_tokens: 2, total_tokens: 7 },
            }),
            { status: 200, headers: { "content-type": "application/json" } },
          ),
      ),
    );
    const t = setupTest();
    const { userId, documentId } = await t.run(async (ctx) => {
      // A free plan that includes the "ask" intent AI check is charged as.
      await ctx.db.insert("plans", {
        key: "free",
        displayName: "Free",
        monthlyQuotaSmall: 5,
        monthlyQuotaLarge: 0,
        maxInputChars: 1000,
        smallThresholdChars: 500,
        smallModel: "openrouter/test/model",
        largeModel: "openrouter/test/model",
        allowedIntents: ["ask"],
      });
      const userId = await ctx.db.insert("users", { email: "a@example.com" });
      const workspaceId = await ctx.db.insert("workspaces", {
        name: "A",
        ownerUserId: userId,
        personal: true,
      });
      await ctx.db.insert("workspaceMembers", { workspaceId, userId, role: "admin" });
      const documentId = await ctx.db.insert("documents", {
        userId,
        workspaceId,
        title: "Doc",
        contentJson: "{}",
        updatedAt: 0,
      });
      return { userId, documentId };
    });
    const as = t.withIdentity({ subject: userId, issuer: "test" });
    await expect(
      as.action(api.ai.aiCheck.checkPassages, { documentId, text: "Some text." }),
    ).rejects.toThrow();
    const { logs, usage } = await t.run(async (ctx) => ({
      logs: await ctx.db.query("aiRequests").collect(),
      usage: await ctx.db.query("usage").collect(),
    }));
    expect(usage[0].smallCount).toBe(0);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ status: "error", outputTokens: 2 });
    expect(logs[0].charged).toBeUndefined();
  });
});

describe("streamAiRun stops the provider stream", () => {
  function fakeRun() {
    const fail = vi.fn(
      async (_err: unknown, _usage?: Usage, _delivered?: boolean) =>
        new ConvexError("failed"),
    );
    const run: AiRun = {
      requestId: "req",
      model: "m",
      tier: "small",
      planKey: "free",
      preamble: "",
      promptChars: 0,
      succeed: vi.fn(async () => 0),
      fail,
    };
    return { run, fail };
  }

  // A provider stream driven by `next`, with a spy on return().
  function fakeHandle(next: () => Promise<IteratorResult<string>>) {
    const ret = vi.fn(async () => ({ done: true as const, value: undefined }));
    const iterator: AsyncIterator<string> = { next, return: ret };
    const handle: StreamHandle = {
      chunks: { [Symbol.asyncIterator]: () => iterator },
      finalize: async () => ({ text: "", inputTokens: 0, outputTokens: 0, model: "m" }),
    };
    return { handle, ret };
  }

  test("a mid-stream failure calls return()", async () => {
    let n = 0;
    const { handle, ret } = fakeHandle(async () => {
      if (n++ === 0) return { done: false, value: "Hi" };
      throw new Error("connection reset");
    });
    const { run, fail } = fakeRun();
    const text = await streamAiRun(run, () => handle).text();
    expect(text).toContain('"chunk":"Hi","requestId":"req"');
    expect(text).toContain('"error"');
    expect(ret).toHaveBeenCalled();
    expect(fail).toHaveBeenCalledTimes(1);
    expect(fail.mock.calls[0][0]).toMatchObject({ message: "connection reset" });
    expect(fail.mock.calls[0][2]).toBe(true); // charged
  });

  test("a client disconnect calls return() and logs client_disconnected", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const { handle, ret } = fakeHandle(async () => {
      if (n++ === 0) return { done: false, value: "Hi" };
      await gate;
      return n > 3 ? { done: true, value: undefined } : { done: false, value: " there" };
    });
    const { run, fail } = fakeRun();
    const reader = streamAiRun(run, () => handle).body!.getReader();
    await reader.read(); // first chunk
    await reader.cancel();
    release();
    await vi.waitFor(() => expect(fail).toHaveBeenCalledTimes(1));
    expect(ret).toHaveBeenCalled();
    expect(fail.mock.calls[0][0]).toMatchObject({ errorCode: "client_disconnected" });
    expect(run.succeed).not.toHaveBeenCalled();
  });

  test("a disconnect after the last chunk still succeeds", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const { handle } = fakeHandle(async () => {
      if (n++ === 0) return { done: false, value: "Hi" };
      await gate;
      return { done: true, value: undefined };
    });
    const { run, fail } = fakeRun();
    const reader = streamAiRun(run, () => handle).body!.getReader();
    await reader.read(); // the whole reply
    await reader.cancel(); // gone before the done frame
    release();
    await vi.waitFor(() => expect(run.succeed).toHaveBeenCalledTimes(1));
    expect(fail).not.toHaveBeenCalled();
  });
});
