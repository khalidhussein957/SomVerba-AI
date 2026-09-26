/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test } from "vitest";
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
      supporting: 0,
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
    expect(claim.supporting).toBe(1);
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
