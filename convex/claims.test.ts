/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { afterEach, describe, expect, test, vi } from "vitest";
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

async function docOwnedBy(t: ReturnType<typeof setupTest>, email: string) {
  return await t.run(async (ctx) => {
    const userId = await ctx.db.insert("users", { email });
    const workspaceId = await ctx.db.insert("workspaces", {
      name: email,
      ownerUserId: userId,
      personal: true,
    });
    await ctx.db.insert("workspaceMembers", { workspaceId, userId, role: "admin" });
    const documentId = await ctx.db.insert("documents", {
      userId,
      workspaceId,
      title: "Thesis",
      contentJson: "{}",
      updatedAt: 0,
    });
    const sourceId = await ctx.db.insert("researchSources", {
      workspaceId,
      userId,
      title: "Paper A",
      content: "Study found X increased by 23%.",
      updatedAt: 0,
    });
    return { userId, workspaceId, documentId, sourceId };
  });
}

describe("claims", () => {
  test("a claim is unsupported until it has supporting evidence", async () => {
    const t = setupTest();
    const a = await docOwnedBy(t, "alice@example.com");
    const asAlice = t.withIdentity({ subject: a.userId, issuer: "test" });

    const claimId = await asAlice.mutation(api.claims.create, {
      documentId: a.documentId,
      text: "  X has a positive relationship with Y.  ",
    });
    let [claim] = await asAlice.query(api.claims.listForDocument, {
      documentId: a.documentId,
    });
    expect(claim).toMatchObject({
      text: "X has a positive relationship with Y.",
      evidence: [],
    });

    await t.run((ctx) =>
      ctx.db.insert("claimEvidence", {
        claimId,
        workspaceId: a.workspaceId,
        sourceId: a.sourceId,
        claim: "X has a positive relationship with Y.",
        role: "supporting",
      }),
    );
    [claim] = await asAlice.query(api.claims.listForDocument, {
      documentId: a.documentId,
    });
    expect(claim.evidence).toMatchObject([{ role: "supporting" }]);
  });

  test("other users can't mark claims in someone else's document", async () => {
    const t = setupTest();
    const a = await docOwnedBy(t, "alice@example.com");
    const b = await docOwnedBy(t, "bob@example.com");
    const asBob = t.withIdentity({ subject: b.userId, issuer: "test" });
    await expect(
      asBob.mutation(api.claims.create, { documentId: a.documentId, text: "x" }),
    ).rejects.toThrow();
  });

  test("deleting the document deletes its claims and their evidence", async () => {
    const t = setupTest();
    const a = await docOwnedBy(t, "alice@example.com");
    const asAlice = t.withIdentity({ subject: a.userId, issuer: "test" });
    const claimId = await asAlice.mutation(api.claims.create, {
      documentId: a.documentId,
      text: "A claim.",
    });
    await t.run((ctx) =>
      ctx.db.insert("claimEvidence", {
        claimId,
        workspaceId: a.workspaceId,
        sourceId: a.sourceId,
        claim: "A claim.",
        role: "supporting",
      }),
    );
    await asAlice.mutation(api.documents.remove, { id: a.documentId });
    const left = await t.run(async (ctx) => ({
      claims: await ctx.db.query("claims").collect(),
      evidence: await ctx.db.query("claimEvidence").collect(),
    }));
    expect(left).toEqual({ claims: [], evidence: [] });
  });
});

describe("find evidence (AI)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("saves supporting/conflicting verdicts, drops unrelated", async () => {
    // Evidence finding is charged as "ask": a paid-plan feature, so
    // alice is Pro (Gemini).
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const verdicts = {
      results: [
        { source: 1, role: "unrelated", confidence: 0.9, quote: "", notes: "" },
        { source: 2, role: "supporting", confidence: 0.8, quote: "X increased by 23%", notes: "Direct finding." },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          candidates: [
            {
              content: { role: "model", parts: [{ text: JSON.stringify(verdicts) }] },
              finishReason: "STOP",
            },
          ],
          usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 40 },
        }),
      ),
    );
    const t = setupTest();
    const a = await docOwnedBy(t, "alice@example.com");
    // A second, newer source: sources are judged newest first, so this
    // one is "Source 1" and Paper A is "Source 2".
    await t.run((ctx) =>
      ctx.db.insert("researchSources", {
        workspaceId: a.workspaceId,
        userId: a.userId,
        title: "Unrelated paper",
        content: "About something else.",
        updatedAt: 1,
      }),
    );
    await t.run((ctx) =>
      ctx.db.insert("userSubscriptions", { userId: a.userId, planKey: "pro", since: 0 }),
    );
    const asAlice = t.withIdentity({ subject: a.userId, issuer: "test" });
    const claimId = await asAlice.mutation(api.claims.create, {
      documentId: a.documentId,
      text: "X has a positive relationship with Y.",
    });

    const result = await asAlice.action(api.ai.claimActions.findEvidence, {
      claimId,
    });
    expect(result).toEqual({ supporting: 1, conflicting: 0 });
    const [claim] = await asAlice.query(api.claims.listForDocument, {
      documentId: a.documentId,
    });
    expect(claim.evidence).toEqual([
      { sourceTitle: "Paper A", role: "supporting", quote: "X increased by 23%" },
    ]);
  });
});

describe("detect claims (AI)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("returns only sentences that appear verbatim in the text", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const text =
      "Sleep improves memory. We will survey 40 students. Exercise   reduces stress.";
    const reply = {
      claims: [
        "Sleep improves memory.",
        "Exercise reduces stress.", // whitespace differs from the text
        "Coffee cures everything.", // invented: not in the text
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          candidates: [
            { content: { role: "model", parts: [{ text: JSON.stringify(reply) }] }, finishReason: "STOP" },
          ],
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20 },
        }),
      ),
    );
    const t = setupTest();
    const a = await docOwnedBy(t, "alice@example.com");
    await t.run((ctx) =>
      ctx.db.insert("userSubscriptions", { userId: a.userId, planKey: "pro", since: 0 }),
    );
    const asAlice = t.withIdentity({ subject: a.userId, issuer: "test" });
    const found = await asAlice.action(api.ai.claimActions.detectClaims, {
      documentId: a.documentId,
      text,
    });
    expect(found).toEqual(["Sleep improves memory.", "Exercise reduces stress."]);
  });
});

describe("AI check", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  test("flags passages found in the text, drops invented ones; paid plans only", async () => {
    vi.stubEnv("GEMINI_API_KEY", "test-key");
    const reply = {
      passages: [
        { text: "In today's world, technology is everywhere.", reason: "Generic opener." },
        { text: "Moreover, it changes everything.", reason: "Invented: not in the text." },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({
          candidates: [
            { content: { role: "model", parts: [{ text: JSON.stringify(reply) }] }, finishReason: "STOP" },
          ],
          usageMetadata: { promptTokenCount: 50, candidatesTokenCount: 20 },
        }),
      ),
    );
    const t = setupTest();
    const a = await docOwnedBy(t, "alice@example.com");
    const asAlice = t.withIdentity({ subject: a.userId, issuer: "test" });
    const args = {
      documentId: a.documentId,
      text: "In today's world, technology is everywhere. We met on Monday.",
    };

    // Charged as "ask", which the Free plan doesn't include.
    await expect(asAlice.action(api.ai.aiCheck.checkPassages, args)).rejects.toThrow(
      /isn't on your Free plan/,
    );

    await t.run((ctx) =>
      ctx.db.insert("userSubscriptions", { userId: a.userId, planKey: "pro", since: 0 }),
    );
    expect(await asAlice.action(api.ai.aiCheck.checkPassages, args)).toEqual([
      { text: "In today's world, technology is everywhere.", reason: "Generic opener." },
    ]);

    // Someone else's document is off limits.
    const b = await docOwnedBy(t, "bob@example.com");
    const asBob = t.withIdentity({ subject: b.userId, issuer: "test" });
    await expect(asBob.action(api.ai.aiCheck.checkPassages, args)).rejects.toThrow(
      /Not found/,
    );
  });
});

describe("orphan claim sweep", () => {
  test("deletes old claims whose mark left the doc; keeps the rest", async () => {
    const t = setupTest();
    const a = await docOwnedBy(t, "alice@example.com");
    const asAlice = t.withIdentity({ subject: a.userId, issuer: "test" });
    const kept = await asAlice.mutation(api.claims.create, {
      documentId: a.documentId,
      text: "Still in the doc.",
    });
    const orphan = await asAlice.mutation(api.claims.create, {
      documentId: a.documentId,
      text: "Deleted from the doc.",
    });
    await t.run(async (ctx) => {
      // The saved doc only carries the first claim's mark.
      await ctx.db.patch(a.documentId, {
        contentJson: JSON.stringify({ marks: [{ type: "claim", attrs: { claimId: kept } }] }),
      });
      await ctx.db.insert("claimEvidence", {
        claimId: orphan,
        workspaceId: a.workspaceId,
        sourceId: a.sourceId,
        claim: "Deleted from the doc.",
        role: "supporting",
      });
    });

    // A day hasn't passed: nothing goes (undo must still work).
    await t.mutation(internal.claims.sweepOrphans, {});
    expect(await t.run((ctx) => ctx.db.query("claims").collect())).toHaveLength(2);

    // Treat both as old: only the orphan and its evidence go.
    await t.mutation(internal.claims.sweepOrphans, { before: Date.now() + 1 });
    const left = await t.run(async (ctx) => ({
      claims: (await ctx.db.query("claims").collect()).map((c) => c._id),
      evidence: await ctx.db.query("claimEvidence").collect(),
    }));
    expect(left).toEqual({ claims: [kept], evidence: [] });
  });
});
