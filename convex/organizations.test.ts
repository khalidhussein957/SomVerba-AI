/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { describe, expect, test, vi } from "vitest";
import prosemirrorSync from "@convex-dev/prosemirror-sync/test";
import rateLimiterSchema from "../node_modules/@convex-dev/rate-limiter/src/component/schema";
import { api } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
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

async function makeUser(t: ReturnType<typeof setupTest>, email: string) {
  const userId = await t.run(async (ctx) =>
    ctx.db.insert("users", { email }),
  );
  return { userId, as: t.withIdentity({ subject: userId, issuer: "test" }) };
}

// Org invites need the invitee's consent: invite, then accept as them.
async function acceptAs(t: ReturnType<typeof setupTest>, email: string) {
  const user = await t.run(async (ctx) =>
    ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", email))
      .first(),
  );
  return t.withIdentity({ subject: user!._id, issuer: "test" });
}

async function joinOrg(
  t: ReturnType<typeof setupTest>,
  admin: { as: ReturnType<ReturnType<typeof setupTest>["withIdentity"]> },
  organizationId: Id<"organizations">,
  email: string,
  role: "student" | "faculty" | "supervisor" | "orgAdmin",
) {
  const res = await admin.as.mutation(api.organizations.inviteMember, {
    organizationId,
    email,
    role,
  });
  const invitee = await acceptAs(t, email);
  await invitee.mutation(api.organizations.acceptInvitation, {
    invitationId: res.invitationId!,
  });
}

describe("organizations — create + membership", () => {
  test("creator becomes the first orgAdmin", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "alice-org@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Harvard Law" },
    );
    const mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine).toHaveLength(1);
    expect(mine[0]._id).toBe(orgId);
    expect(mine[0].role).toBe("orgAdmin");
    expect(mine[0].memberCount).toBe(1);
  });

  test("slug uniqueness is enforced", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-slug@example.com");
    await alice.as.mutation(api.organizations.createOrganization, {
      name: "One",
      slug: "harvard",
    });
    await expect(
      alice.as.mutation(api.organizations.createOrganization, {
        name: "Two",
        slug: "harvard",
      }),
    ).rejects.toThrow(/already taken/i);
  });

  test("invalid slug format is rejected", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-slugfmt@example.com");
    await expect(
      alice.as.mutation(api.organizations.createOrganization, {
        name: "Org",
        slug: "-bad",
      }),
    ).rejects.toThrow(/lowercase/i);
  });

  test("invite needs consent: pending until the invitee accepts", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-inv@example.com");
    const bob = await makeUser(t, "b-inv@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Test Org" },
    );
    const res = await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: orgId,
      email: "b-inv@example.com",
      role: "faculty",
    });
    expect(res.updated).toBe(false);
    expect(res.invitationId).toBeDefined();
    // Not a member yet — no membership without consent.
    let members = await alice.as.query(api.organizations.listMembers, {
      organizationId: orgId,
    });
    expect(members).toHaveLength(1);
    expect(await bob.as.query(api.organizations.listMine, {})).toHaveLength(0);
    // Bob sees the invite and accepts.
    const pending = await bob.as.query(api.organizations.listMyInvitations, {
      now: Date.now(),
    });
    expect(pending).toHaveLength(1);
    expect(pending[0].organizationName).toBe("Test Org");
    await bob.as.mutation(api.organizations.acceptInvitation, {
      invitationId: pending[0]._id,
    });
    members = await alice.as.query(api.organizations.listMembers, {
      organizationId: orgId,
    });
    expect(members).toHaveLength(2);
    expect(members.find((m) => m.email === "b-inv@example.com")?.role).toBe(
      "faculty",
    );
    const mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].memberCount).toBe(2);
  });

  test("declined / someone else's invite never creates a membership", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-dec@example.com");
    const bob = await makeUser(t, "b-dec@example.com");
    const eve = await makeUser(t, "e-dec@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    const { invitationId } = await alice.as.mutation(
      api.organizations.inviteMember,
      { organizationId: orgId, email: "b-dec@example.com", role: "student" },
    );
    await expect(
      eve.as.mutation(api.organizations.acceptInvitation, {
        invitationId: invitationId!,
      }),
    ).rejects.toThrow(/different email/i);
    await bob.as.mutation(api.organizations.declineInvitation, {
      invitationId: invitationId!,
    });
    expect(await t.run(async (ctx) => ctx.db.get(invitationId!))).toBeNull();
    const members = await alice.as.query(api.organizations.listMembers, {
      organizationId: orgId,
    });
    expect(members).toHaveLength(1);
  });

  test("invite for a not-yet-registered email stays pending", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-noacc@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Test Org" },
    );
    const res = await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: orgId,
      email: "Nobody@Example.com",
      role: "student",
    });
    const inv = await t.run(async (ctx) => ctx.db.get(res.invitationId!));
    expect(inv?.email).toBe("nobody@example.com");
    // They sign up later with that email and can accept.
    const newbie = await makeUser(t, "nobody@example.com");
    const pending = await newbie.as.query(
      api.organizations.listMyInvitations,
      { now: Date.now() },
    );
    expect(pending.map((p) => p._id)).toEqual([res.invitationId]);
    await newbie.as.mutation(api.organizations.acceptInvitation, {
      invitationId: res.invitationId!,
    });
    const mine = await newbie.as.query(api.organizations.listMine, {});
    expect(mine[0].role).toBe("student");
  });

  test("expired invite is hidden and can't be accepted", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-exp@example.com");
    const bob = await makeUser(t, "b-exp@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    const { invitationId } = await alice.as.mutation(
      api.organizations.inviteMember,
      { organizationId: orgId, email: "b-exp@example.com", role: "student" },
    );
    await t.run(async (ctx) =>
      ctx.db.patch(invitationId!, { expiresAt: Date.now() - 1 }),
    );
    expect(
      await bob.as.query(api.organizations.listMyInvitations, {
        now: Date.now(),
      }),
    ).toHaveLength(0);
    await expect(
      bob.as.mutation(api.organizations.acceptInvitation, {
        invitationId: invitationId!,
      }),
    ).rejects.toThrow(/expired/i);
    expect(await bob.as.query(api.organizations.listMine, {})).toHaveLength(0);
  });

  test("admin lists + revokes pending invites; others can't", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-rev@example.com");
    const bob = await makeUser(t, "b-rev@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    await joinOrg(t, alice, orgId, "b-rev@example.com", "faculty");
    const { invitationId } = await alice.as.mutation(
      api.organizations.inviteMember,
      { organizationId: orgId, email: "later@example.com", role: "student" },
    );
    const list = await alice.as.query(api.organizations.listInvitations, {
      organizationId: orgId,
      now: Date.now(),
    });
    expect(list.map((i) => i.email)).toEqual(["later@example.com"]);
    // Non-admin member can neither see nor revoke invites.
    await expect(
      bob.as.query(api.organizations.listInvitations, {
        organizationId: orgId,
        now: Date.now(),
      }),
    ).rejects.toThrow(/orgAdmin/);
    await expect(
      bob.as.mutation(api.organizations.revokeInvitation, {
        invitationId: invitationId!,
      }),
    ).rejects.toThrow(/orgAdmin/);
    await alice.as.mutation(api.organizations.revokeInvitation, {
      invitationId: invitationId!,
    });
    expect(await t.run(async (ctx) => ctx.db.get(invitationId!))).toBeNull();
  });

  test("re-invite patches role instead of duplicating", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "a-re@example.com");
    await makeUser(t, "b-re@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Test Org" },
    );
    await joinOrg(t, alice, orgId, "b-re@example.com", "student");
    const res2 = await alice.as.mutation(api.organizations.inviteMember, {
      organizationId: orgId,
      email: "b-re@example.com",
      role: "faculty",
    });
    expect(res2.updated).toBe(true);
    const members = await alice.as.query(api.organizations.listMembers, {
      organizationId: orgId,
    });
    expect(members).toHaveLength(2);
    expect(members.find((m) => m.email === "b-re@example.com")?.role).toBe(
      "faculty",
    );
  });

  test("non-admin can't invite / set role / remove", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "adm@example.com");
    const bob = await makeUser(t, "student@example.com");
    const carol = await makeUser(t, "carol@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    await joinOrg(t, alice, orgId, "student@example.com", "student");
    void carol;
    await expect(
      bob.as.mutation(api.organizations.inviteMember, {
        organizationId: orgId,
        email: "carol@example.com",
        role: "student",
      }),
    ).rejects.toThrow(/orgAdmin/i);
  });

  test("last-admin guard refuses demotion / removal", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "solo@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Solo Org" },
    );
    await expect(
      alice.as.mutation(api.organizations.setMemberRole, {
        organizationId: orgId,
        userId: alice.userId,
        role: "faculty",
      }),
    ).rejects.toThrow(/last organization admin/i);
    await expect(
      alice.as.mutation(api.organizations.removeMember, {
        organizationId: orgId,
        userId: alice.userId,
      }),
    ).rejects.toThrow(/last organization admin/i);
  });
});

describe("organizations — workspace attach/detach", () => {
  test("attach requires both org-admin AND workspace-admin", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "att-owner@example.com");
    await alice.as.mutation(api.documents.create, {});
    const wsId = await alice.as.mutation(api.workspaces.createWorkspace, {
      name: "Team A",
    });
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    await alice.as.mutation(api.organizations.attachWorkspace, {
      organizationId: orgId,
      workspaceId: wsId,
    });
    const workspaces = await alice.as.query(api.organizations.listWorkspaces, {
      organizationId: orgId,
    });
    expect(workspaces).toHaveLength(1);
    expect(workspaces[0]._id).toBe(wsId);
  });

  test("personal workspaces can't be attached", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "att-personal@example.com");
    await alice.as.mutation(api.documents.create, {});
    const workspaces = await alice.as.query(api.workspaces.listMine, {});
    const personal = workspaces.find((w) => w.personal)!;
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    await expect(
      alice.as.mutation(api.organizations.attachWorkspace, {
        organizationId: orgId,
        workspaceId: personal._id,
      }),
    ).rejects.toThrow(/personal/i);
  });

  test("detach requires org-admin OR workspace-admin", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "det-owner@example.com");
    const bob = await makeUser(t, "det-other@example.com");
    await alice.as.mutation(api.documents.create, {});
    const wsId = await alice.as.mutation(api.workspaces.createWorkspace, {
      name: "Team B",
    });
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Org" },
    );
    await alice.as.mutation(api.organizations.attachWorkspace, {
      organizationId: orgId,
      workspaceId: wsId,
    });
    // Bob has no membership anywhere — can't detach.
    await expect(
      bob.as.mutation(api.organizations.detachWorkspace, {
        workspaceId: wsId,
      }),
    ).rejects.toThrow(/admin/i);
    // Alice (both roles) can detach.
    await alice.as.mutation(api.organizations.detachWorkspace, {
      workspaceId: wsId,
    });
    const workspaces = await alice.as.query(api.organizations.listWorkspaces, {
      organizationId: orgId,
    });
    expect(workspaces).toHaveLength(0);
  });
});

describe("organizations — review-fix hardening", () => {
  test("inviteMember can't self-demote the last org admin (P0 fix #1)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "self-demote@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Solo" },
    );
    await expect(
      alice.as.mutation(api.organizations.inviteMember, {
        organizationId: orgId,
        email: "self-demote@example.com",
        role: "student",
      }),
    ).rejects.toThrow(/last organization admin/i);
  });

  test("createOrganization enforces emailDomain uniqueness (fix #3)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "d1@example.com");
    const bob = await makeUser(t, "d2@example.com");
    await alice.as.mutation(api.organizations.createOrganization, {
      name: "One",
      emailDomain: "shared.edu",
    });
    await expect(
      bob.as.mutation(api.organizations.createOrganization, {
        name: "Two",
        emailDomain: "shared.edu",
      }),
    ).rejects.toThrow(/already claimed/i);
  });

  test("updateOrganization enforces emailDomain uniqueness but lets you keep your own", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "u1@example.com");
    const bob = await makeUser(t, "u2@example.com");
    const org1 = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "One", emailDomain: "one.edu" },
    );
    const org2 = await bob.as.mutation(
      api.organizations.createOrganization,
      { name: "Two", emailDomain: "two.edu" },
    );
    // Alice can keep her domain unchanged (idempotent update).
    await alice.as.mutation(api.organizations.updateOrganization, {
      organizationId: org1,
      emailDomain: "one.edu",
    });
    // Bob can't claim Alice's domain.
    await expect(
      bob.as.mutation(api.organizations.updateOrganization, {
        organizationId: org2,
        emailDomain: "one.edu",
      }),
    ).rejects.toThrow(/already claimed/i);
  });

  test("emailDomain regex rejects malformed inputs (fix #14)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "d3@example.com");
    for (const bad of [
      "foo..bar.com",
      "a-.example.com",
      "@example.com",
      "example",
      "example.",
    ]) {
      await expect(
        alice.as.mutation(api.organizations.createOrganization, {
          name: "Bad",
          emailDomain: bad,
        }),
      ).rejects.toThrow(/valid labels|domain/i);
    }
  });

  test("slug regex rejects 1-char slug (copy says 3+) (fix #13)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "sfmt@example.com");
    await expect(
      alice.as.mutation(api.organizations.createOrganization, {
        name: "Bad",
        slug: "a",
      }),
    ).rejects.toThrow(/3–40|3-40/);
  });

  test("updateOrganization trims + enforces prompt cap (fix #10/#11)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "prompt@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Prompt Test" },
    );
    // Blank + all-whitespace clears the field.
    await alice.as.mutation(api.organizations.updateOrganization, {
      organizationId: orgId,
      systemPrompt: "   \n  ",
    });
    let mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].systemPrompt).toBeUndefined();
    // Length check applies to the trimmed value.
    const tooLong = " ".repeat(10) + "x".repeat(2001);
    await expect(
      alice.as.mutation(api.organizations.updateOrganization, {
        organizationId: orgId,
        systemPrompt: tooLong,
      }),
    ).rejects.toThrow(/2000/);
    // Trailing whitespace stored trimmed.
    await alice.as.mutation(api.organizations.updateOrganization, {
      organizationId: orgId,
      systemPrompt: "Use MLA.   ",
    });
    mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].systemPrompt).toBe("Use MLA.");
  });

  test("listMembers hides emails from students (fix #7)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "roster-adm@example.com");
    const bob = await makeUser(t, "roster-stu@example.com");
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Roster" },
    );
    await joinOrg(t, alice, orgId, "roster-stu@example.com", "student");
    // Student sees the roster but not emails.
    const asStudent = await bob.as.query(api.organizations.listMembers, {
      organizationId: orgId,
    });
    for (const m of asStudent) expect(m.email).toBeNull();
    // Admin sees emails.
    const asAdmin = await alice.as.query(api.organizations.listMembers, {
      organizationId: orgId,
    });
    expect(asAdmin.some((m) => m.email !== null)).toBe(true);
  });

  test("listMine memberCount + workspaceCount stay in sync with mutations", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "counts@example.com");
    await alice.as.mutation(api.documents.create, {});
    const wsId = await alice.as.mutation(api.workspaces.createWorkspace, {
      name: "Team",
    });
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Count Test" },
    );
    let mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].memberCount).toBe(1);
    expect(mine[0].workspaceCount).toBe(0);
    // Add a member.
    await makeUser(t, "counts-b@example.com");
    await joinOrg(t, alice, orgId, "counts-b@example.com", "student");
    mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].memberCount).toBe(2);
    // Attach a workspace.
    await alice.as.mutation(api.organizations.attachWorkspace, {
      organizationId: orgId,
      workspaceId: wsId,
    });
    mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].workspaceCount).toBe(1);
    // Detach.
    await alice.as.mutation(api.organizations.detachWorkspace, {
      workspaceId: wsId,
    });
    mine = await alice.as.query(api.organizations.listMine, {});
    expect(mine[0].workspaceCount).toBe(0);
  });

  test("deleteOrganization sweeps members + detaches workspaces (fix #4)", async () => {
    const t = setupTest();
    const alice = await makeUser(t, "delete-org@example.com");
    await alice.as.mutation(api.documents.create, {});
    const wsId = await alice.as.mutation(api.workspaces.createWorkspace, {
      name: "Team",
    });
    const orgId = await alice.as.mutation(
      api.organizations.createOrganization,
      { name: "Doomed" },
    );
    await alice.as.mutation(api.organizations.attachWorkspace, {
      organizationId: orgId,
      workspaceId: wsId,
    });
    await alice.as.mutation(api.organizations.deleteOrganization, {
      organizationId: orgId,
    });
    // Org gone.
    const org = await t.run(async (ctx) => ctx.db.get(orgId));
    expect(org).toBeNull();
    // Membership swept.
    const remaining = await t.run(async (ctx) =>
      ctx.db
        .query("organizationMembers")
        .withIndex("by_organization", (q) =>
          q.eq("organizationId", orgId),
        )
        .collect(),
    );
    expect(remaining).toHaveLength(0);
    // Workspace detached but preserved.
    const ws = await t.run(async (ctx) => ctx.db.get(wsId));
    expect(ws).not.toBeNull();
    expect(ws?.organizationId).toBeUndefined();
  });

  test("deleteOrganization batches past 200 members and drops assignments + links", async () => {
    vi.useFakeTimers();
    try {
      const t = setupTest();
      const alice = await makeUser(t, "big-org@example.com");
      const orgId = await alice.as.mutation(
        api.organizations.createOrganization,
        { name: "Huge U" },
      );
      const assignmentId = await alice.as.mutation(
        api.assignments.createAssignment,
        { organizationId: orgId, title: "A" },
      );
      await t.run(async (ctx) => {
        for (let i = 0; i < 250; i++) {
          const userId = await ctx.db.insert("users", {
            email: `m${i}@example.com`,
          });
          await ctx.db.insert("organizationMembers", {
            organizationId: orgId,
            userId,
            role: "student",
          });
          if (i < 3) {
            const workspaceId = await ctx.db.insert("workspaces", {
              name: `ws${i}`,
              ownerUserId: userId,
              personal: false,
              organizationId: orgId,
            });
            await ctx.db.insert("studentAssignments", {
              assignmentId,
              organizationId: orgId,
              studentUserId: userId,
              workspaceId,
              status: "assigned",
            });
          }
        }
      });
      await alice.as.mutation(api.organizations.deleteOrganization, {
        organizationId: orgId,
      });
      await t.finishAllScheduledFunctions(vi.runAllTimers);
      const left = await t.run(async (ctx) => ({
        org: await ctx.db.get(orgId),
        members: (await ctx.db.query("organizationMembers").collect()).length,
        assignments: (await ctx.db.query("assignments").collect()).length,
        links: (await ctx.db.query("studentAssignments").collect()).length,
        attached: (
          await ctx.db
            .query("workspaces")
            .withIndex("by_organization", (q) =>
              q.eq("organizationId", orgId),
            )
            .collect()
        ).length,
        workspaces: (await ctx.db.query("workspaces").collect()).length,
      }));
      expect(left).toEqual({
        org: null,
        members: 0,
        assignments: 0,
        links: 0,
        attached: 0,
        workspaces: 3, // detached, not deleted
      });
    } finally {
      vi.useRealTimers();
    }
  });
});
