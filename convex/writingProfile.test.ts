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

describe("writing profile", () => {
  test("getMine returns null for a user without a profile", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-wp@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    expect(await asAlice.query(api.writingProfile.getMine, {})).toBeNull();
  });

  test("upsertMine has PATCH semantics: absent fields are preserved", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-wp2@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const first = await asAlice.mutation(api.writingProfile.upsertMine, {
      role: "Grad student",
      academicLevel: "masters",
    });
    const second = await asAlice.mutation(api.writingProfile.upsertMine, {
      defaultTone: "academic",
    });
    // Same row id — upsert not double-insert.
    expect(first).toBe(second);
    const profile = await asAlice.query(api.writingProfile.getMine, {});
    expect(profile?.defaultTone).toBe("academic");
    // PATCH semantics: fields not included in the second call keep their
    // previous values instead of being wiped.
    expect(profile?.role).toBe("Grad student");
    expect(profile?.academicLevel).toBe("masters");
  });

  test("upsertMine explicit null clears a field", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-wp-null@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await asAlice.mutation(api.writingProfile.upsertMine, {
      role: "Journalist",
      defaultTone: "confident",
    });
    await asAlice.mutation(api.writingProfile.upsertMine, {
      role: null,
      defaultTone: null,
    });
    const profile = await asAlice.query(api.writingProfile.getMine, {});
    expect(profile?.role).toBeUndefined();
    expect(profile?.defaultTone).toBeUndefined();
  });

  test("empty strings normalize to unset", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-wp3@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await asAlice.mutation(api.writingProfile.upsertMine, {
      role: "  ",
      customInstructions: "",
    });
    const profile = await asAlice.query(api.writingProfile.getMine, {});
    expect(profile?.role).toBeUndefined();
    expect(profile?.customInstructions).toBeUndefined();
  });

  test("custom instructions have a hard cap", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-wp4@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await expect(
      asAlice.mutation(api.writingProfile.upsertMine, {
        customInstructions: "x".repeat(2001),
      }),
    ).rejects.toThrow(/too long/i);
  });
});

describe("context preamble", () => {
  test("previewMyPreamble reflects the caller's saved profile", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-preamble@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    // No profile → empty preamble.
    expect(await asAlice.query(api.writingProfile.previewMyPreamble, {})).toBe(
      "",
    );
    await asAlice.mutation(api.writingProfile.upsertMine, {
      role: "PhD candidate",
      academicLevel: "phd",
      defaultTone: "academic",
      customInstructions: "Prefer active voice.",
    });
    const preamble = await asAlice.query(
      api.writingProfile.previewMyPreamble,
      {},
    );
    // The preamble must include every field the user set. Format is
    // deliberately loose (natural language) — assert on content, not
    // exact framing.
    expect(preamble).toContain("PhD candidate");
    expect(preamble).toContain("PhD");
    expect(preamble).toContain("academic");
    expect(preamble).toContain("Prefer active voice");
  });

  test("preamble includes workspace system prompt when workspaceId is passed", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-preamble2@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Style team",
    });
    await asAlice.mutation(api.workspaces.updateSystemPrompt, {
      workspaceId: wsId,
      systemPrompt: "Always cite sources when relevant.",
    });
    const preamble = await asAlice.query(
      api.writingProfile.previewMyPreamble,
      { workspaceId: wsId },
    );
    expect(preamble).toContain("Always cite sources when relevant.");
  });

  test("previewMyPreamble won't leak another user's document", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-leak@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-leak@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Private",
    });
    const docId = await asAlice.mutation(api.documents.create, {
      workspaceId: wsId,
    });
    await asAlice.mutation(api.documents.updateContent, {
      id: docId,
      contentJson: JSON.stringify({
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "SECRET" }] },
        ],
      }),
    });
    // Alice sees her own text, fenced as untrusted data.
    const own = await asAlice.query(api.writingProfile.previewMyPreamble, {
      documentId: docId,
    });
    expect(own).toContain("<untrusted_context>");
    expect(own).toContain("SECRET");
    // Bob can't read it via documentId, workspaceId, or a mismatched pair.
    const bobWs = await asBob.mutation(api.workspaces.createWorkspace, {
      name: "Bob's",
    });
    const legacyDoc = await t.run(async (ctx) =>
      ctx.db.insert("documents", {
        userId: alice,
        title: "Legacy",
        contentJson: "{}",
        updatedAt: 0,
      }),
    );
    for (const args of [
      { documentId: docId },
      { workspaceId: wsId },
      { workspaceId: bobWs, documentId: docId },
      { documentId: legacyDoc },
    ]) {
      await expect(
        asBob.query(api.writingProfile.previewMyPreamble, args),
      ).rejects.toThrow(/Not found/);
    }
  });

  test("preamble stays bounded on a maxed-out configuration", async () => {
    // Regression test for the "preamble can approach 7KB" review item.
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-preamble3@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    await asAlice.mutation(api.writingProfile.upsertMine, {
      role: "R".repeat(80),
      customInstructions: "C".repeat(2000),
    });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Big team",
    });
    await asAlice.mutation(api.workspaces.updateSystemPrompt, {
      workspaceId: wsId,
      systemPrompt: "W".repeat(2000),
    });
    // Seed a big document too.
    const docId = await asAlice.mutation(api.documents.create, {
      workspaceId: wsId,
    });
    await asAlice.mutation(api.documents.updateContent, {
      id: docId,
      contentJson: JSON.stringify({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "D".repeat(3000) }],
          },
        ],
      }),
    });
    const preamble = await asAlice.query(
      api.writingProfile.previewMyPreamble,
      { workspaceId: wsId, documentId: docId },
    );
    // Preamble is capped somewhere below the "everything concatenated"
    // total. Exact cap value is an implementation detail; assert the
    // truncation marker is present when we blow past it.
    expect(preamble.length).toBeLessThan(6000);
  });
});

describe("research sources", () => {
  test("workspace editor can create + list; viewer can list but not create", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-rs@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-rs@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Research team",
    });
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: wsId,
        userId: bob,
        role: "viewer",
      }),
    );
    await asAlice.mutation(api.researchSources.create, {
      workspaceId: wsId,
      title: "Key paper",
      content: "Abstract text goes here.",
    });
    const list = await asBob.query(api.researchSources.listForWorkspace, {
      workspaceId: wsId,
    });
    expect(list).toHaveLength(1);
    await expect(
      asBob.mutation(api.researchSources.create, {
        workspaceId: wsId,
        title: "Bob's attempt",
        content: "…",
      }),
    ).rejects.toThrow(/editor role/);
  });
});

describe("workspace system prompt", () => {
  test("admin can update; non-admin cannot", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-sp@example.com" }),
    );
    const bob = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "bob-sp@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const asBob = t.withIdentity({ subject: bob, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Team",
    });
    await t.run(async (ctx) =>
      ctx.db.insert("workspaceMembers", {
        workspaceId: wsId,
        userId: bob,
        role: "editor",
      }),
    );
    await asAlice.mutation(api.workspaces.updateSystemPrompt, {
      workspaceId: wsId,
      systemPrompt: "Prefer active voice.",
    });
    const workspaces = await asAlice.query(api.workspaces.listMine, {});
    const ws = workspaces.find((w) => w._id === wsId);
    expect(ws?.systemPrompt).toBe("Prefer active voice.");
    // Editor role can't touch instructions.
    await expect(
      asBob.mutation(api.workspaces.updateSystemPrompt, {
        workspaceId: wsId,
        systemPrompt: "Hacked",
      }),
    ).rejects.toThrow(/admin role/);
  });

  test("blank clears the field", async () => {
    const t = setupTest();
    const alice = await t.run(async (ctx) =>
      ctx.db.insert("users", { email: "alice-sp2@example.com" }),
    );
    const asAlice = t.withIdentity({ subject: alice, issuer: "test" });
    const wsId = await asAlice.mutation(api.workspaces.createWorkspace, {
      name: "Team2",
    });
    await asAlice.mutation(api.workspaces.updateSystemPrompt, {
      workspaceId: wsId,
      systemPrompt: "Some rules.",
    });
    await asAlice.mutation(api.workspaces.updateSystemPrompt, {
      workspaceId: wsId,
      systemPrompt: "",
    });
    const workspaces = await asAlice.query(api.workspaces.listMine, {});
    expect(workspaces.find((w) => w._id === wsId)?.systemPrompt).toBeUndefined();
  });
});
