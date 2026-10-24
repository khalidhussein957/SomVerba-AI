import { savedProposalDraft } from "./proposalDraft";
import { defenceValidator, approvalFields } from "./defenceWorkflow";
import { defineSchema, defineTable } from "convex/server";
import { authTables } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { researchMetadataFields } from "./researchMetadata";

export default defineSchema({
  ...authTables,

  extensionTokens: defineTable({
    userId: v.id("users"),
    tokenHash: v.string(),
    expiresAt: v.number(),
  })
    .index("by_hash", ["tokenHash"])
    .index("by_user", ["userId"])
    .index("by_expires", ["expiresAt"]),

  // Every AI action logs one row here so we can rebuild usage / cost /
  // latency dashboards later without instrumenting each call site.
  aiRequests: defineTable({
    userId: v.id("users"),
    feature: v.string(),
    model: v.string(),
    tier: v.optional(v.union(v.literal("small"), v.literal("large"))),
    inputTokens: v.number(),
    outputTokens: v.number(),
    latencyMs: v.number(),
    status: v.union(v.literal("success"), v.literal("error")),
    errorMessage: v.optional(v.string()),
    // Version tracking for prompt regressions. Optional so pre-Phase-4
    // rows that never carried a prompt id still validate.
    promptId: v.optional(v.string()),
    promptVersion: v.optional(v.number()),
    // Estimated cost in micro-USD (1 USD = 1_000_000). Computed from
    // the per-model pricing table in convex/ai/pricing.ts. Zero when
    // the model isn't in the table; optional for legacy rows.
    costMicroUsd: v.optional(v.number()),
    // Groups one request's rows (failed fallback attempts + the final
    // row). The row is written when the attempt settles, so
    // _creationTime is its completion time.
    requestId: v.optional(v.string()),
    provider: v.optional(v.string()),
    // ProviderFailureKind on error rows ("credit", "timeout", ...).
    errorCode: v.optional(v.string()),
    // Error row whose partial output already reached the user, so the
    // reserved slot/credits were kept instead of refunded.
    charged: v.optional(v.boolean()),
    // User feedback on the delivered suggestion (ai/feedback.ts), set
    // on the success row: did they keep it, and 👍/👎.
    outcome: v.optional(v.union(v.literal("accepted"), v.literal("rejected"))),
    rating: v.optional(v.union(v.literal("up"), v.literal("down"))),
    // Workspace the request ran in (team/institutional analytics).
    // Optional: chat, research and legacy rows carry none.
    workspaceId: v.optional(v.id("workspaces")),
  })
    .index("by_user", ["userId"])
    .index("by_request", ["requestId"])
    // Monthly research-quota count (billing/resourceQuota.ts).
    .index("by_user_and_feature", ["userId", "feature"]),

  // Admin-editable plan configuration. Nothing about pricing/quotas/models
  // is hard-coded in application source — seed defaults land in this
  // table on first run and admins edit rows via /admin.
  //
  // Phase 7 added the resource quotas (documents / files / research) and
  // the SNAP price binding fields. All Phase-7 fields are optional so
  // pre-existing plan rows keep validating; the enforcement path falls
  // back to unlimited when a field is unset.
  plans: defineTable({
    key: v.string(), // "free" | "pro" | "academic" | "team"
    displayName: v.string(),
    monthlyQuotaSmall: v.number(), // fast/cheap actions per month
    monthlyQuotaLarge: v.number(), // premium actions per month (0 = disabled)
    maxInputChars: v.number(), // largest single request allowed
    smallThresholdChars: v.number(), // <= this length → small tier
    smallModel: v.string(), // e.g. "gemini-3.1-flash-lite"
    largeModel: v.string(), // e.g. "gemini-3.8-flash"
    // Per-feature model overrides (AI_FEATURES key → model), e.g.
    // grammar on a cheap model, project-review on a strong one.
    // Unlisted features use small/large by length. Quota still
    // counts by tier either way.
    featureModels: v.optional(v.record(v.string(), v.string())),
    allowedIntents: v.array(v.string()),

    // Resource quotas (Phase 7). undefined = unlimited.
    maxDocuments: v.optional(v.number()),
    maxFileStorageMb: v.optional(v.number()),
    monthlyResearchQueries: v.optional(v.number()),
    // Pricing surface (Phase 7). Prices are USD, minor units (cents).
    priceMonthlyCents: v.optional(v.number()),
    priceYearlyCents: v.optional(v.number()),
    // SNAP price ids (from the merchant dashboard). undefined = the
    // plan is free / doesn't need checkout.
    snapPriceIdMonthly: v.optional(v.string()),
    snapPriceIdYearly: v.optional(v.string()),

    // Workspace-billing fields (Phase 9.2). `includedSeats` is the
    // seat count the base price covers; the invite path refuses to
    // add a member beyond this cap unless the plan also has a
    // per-seat surcharge configured. Free / personal plans leave
    // `includedSeats` unset and are treated as 1-seat for the seat
    // check. `isTeamPlan` opts a plan in to the workspace plan
    // picker so admins don't see per-user plans (pro/academic).
    includedSeats: v.optional(v.number()),
    perSeatMonthlyCents: v.optional(v.number()),
    perSeatYearlyCents: v.optional(v.number()),
    // SNAP per-seat prices, billed as a subscription item for seats
    // beyond `includedSeats`.
    snapSeatPriceIdMonthly: v.optional(v.string()),
    snapSeatPriceIdYearly: v.optional(v.string()),
    isTeamPlan: v.optional(v.boolean()),
  }).index("by_key", ["key"]),

  // Which plan a user is on + full SNAP subscription state. Absence of
  // a row = free. Phase 7 added the SNAP linkage + status columns; the
  // legacy Phase-1 shape (planKey + since only) is preserved because
  // all new fields are optional.
  userSubscriptions: defineTable({
    userId: v.id("users"),
    planKey: v.string(),
    since: v.number(),
    // Snapshot of the SNAP subscription lifecycle. Kept in sync via
    // webhook (billing/webhook.ts). Non-billed plans (free) leave
    // these unset.
    snapCustomerId: v.optional(v.string()),
    snapSubscriptionId: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("incomplete"),
        v.literal("incomplete_expired"),
        v.literal("trialing"),
        v.literal("active"),
        v.literal("past_due"),
        v.literal("canceled"),
      ),
    ),
    interval: v.optional(v.union(v.literal("month"), v.literal("year"))),
    currentPeriodEnd: v.optional(v.number()), // unix ms
    cancelAtPeriodEnd: v.optional(v.boolean()),
    trialEndsAt: v.optional(v.number()),
    // Kept so the UI can link to the hosted invoice when a fresh sub
    // is created in `incomplete` state and needs payment to activate.
    latestInvoiceId: v.optional(v.string()),
    latestInvoiceUrl: v.optional(v.string()),
    // Occurrence time of the newest subscription event applied to this
    // row; older (out-of-order) events are ignored by the webhook.
    lastEventAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_snap_subscription", ["snapSubscriptionId"])
    .index("by_snap_customer", ["snapCustomerId"]),

  // Team-plan subscription for a workspace. Parallel to
  // `userSubscriptions` but keyed on `workspaceId` — an admin
  // subscribing their team stores the SNAP linkage here, and the
  // webhook routes events with `metadata.workspaceId` into this
  // table. Absence of a row = the workspace is on the implicit free
  // tier (1 seat / whatever the free plan allows). `seatCount` is
  // the number of paid seats — capped at the plan's `includedSeats`
  // when no per-seat surcharge is configured.
  workspaceSubscriptions: defineTable({
    workspaceId: v.id("workspaces"),
    planKey: v.string(),
    since: v.number(),
    seatCount: v.number(),
    snapCustomerId: v.optional(v.string()),
    snapSubscriptionId: v.optional(v.string()),
    // SNAP subscription item carrying the extra (per-seat) seats.
    snapSeatItemId: v.optional(v.string()),
    status: v.optional(
      v.union(
        v.literal("incomplete"),
        v.literal("incomplete_expired"),
        v.literal("trialing"),
        v.literal("active"),
        v.literal("past_due"),
        v.literal("canceled"),
      ),
    ),
    interval: v.optional(v.union(v.literal("month"), v.literal("year"))),
    currentPeriodEnd: v.optional(v.number()),
    cancelAtPeriodEnd: v.optional(v.boolean()),
    trialEndsAt: v.optional(v.number()),
    latestInvoiceId: v.optional(v.string()),
    latestInvoiceUrl: v.optional(v.string()),
    lastEventAt: v.optional(v.number()),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_snap_subscription", ["snapSubscriptionId"])
    .index("by_snap_customer", ["snapCustomerId"]),

  // Every processed SNAP webhook lands here for audit + idempotency.
  // The unique constraint on `snapEventId` is enforced in application
  // code by looking the id up on `by_event` before processing.
  billingEvents: defineTable({
    snapEventId: v.string(),
    type: v.string(),
    livemode: v.boolean(),
    userId: v.optional(v.id("users")),
    // Set (in place of userId) when the event was resolved to a
    // workspace subscription via `metadata.workspaceId`. Phase 9.2.
    workspaceId: v.optional(v.id("workspaces")),
    payload: v.string(), // JSON string
    receivedAt: v.number(),
    processedAt: v.optional(v.number()),
    errorMessage: v.optional(v.string()),
    // Processed but deliberately not applied (stale / illegal status
    // transition); unlike errorMessage, never retried.
    ignoredReason: v.optional(v.string()),
  })
    .index("by_event", ["snapEventId"])
    .index("by_user_and_time", ["userId", "receivedAt"])
    .index("by_type", ["type"]),

  // Invoice snapshots pushed in by the webhook. Retained separately
  // from billingEvents so the "invoices" tab on /dashboard/subscription
  // is a plain query rather than a scan across event payloads.
  invoices: defineTable({
    // Optional as of Phase 9.2 review: workspace-scoped invoices
    // deliberately leave `userId` unset so they don't leak into the
    // owner's personal /dashboard/subscription tab. Legacy per-user
    // invoices continue to carry `userId` and are filtered on that.
    userId: v.optional(v.id("users")),
    workspaceId: v.optional(v.id("workspaces")),
    snapInvoiceId: v.string(),
    snapSubscriptionId: v.optional(v.string()),
    amountCents: v.number(),
    currency: v.string(), // "USD"
    status: v.union(
      v.literal("draft"),
      v.literal("open"),
      v.literal("paid"),
      v.literal("void"),
      v.literal("payment_failed"),
    ),
    hostedUrl: v.optional(v.string()),
    paidAt: v.optional(v.number()),
    dueAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_user_and_updated", ["userId", "updatedAt"])
    .index("by_workspace_and_updated", ["workspaceId", "updatedAt"])
    .index("by_snap_invoice", ["snapInvoiceId"]),

  // Monthly usage counters per user, per tier. O(1) lookup by (user, month).
  usage: defineTable({
    userId: v.id("users"),
    monthYear: v.string(), // "2026-07"
    smallCount: v.number(),
    largeCount: v.number(),
  }).index("by_user_and_month", ["userId", "monthYear"]),

  // Prepaid AI credits (see convex/credits.ts). Spent only once the
  // plan's monthly quota for the action's tier is used up. No expiry.
  // A credit account: exactly one of userId (personal) / workspaceId
  // (Team workspace) is set.
  creditBalances: defineTable({
    userId: v.optional(v.id("users")),
    workspaceId: v.optional(v.id("workspaces")),
    balance: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_workspace", ["workspaceId"]),
  creditLedger: defineTable({
    // The account, as on creditBalances: userId or workspaceId.
    userId: v.optional(v.id("users")),
    workspaceId: v.optional(v.id("workspaces")),
    // Who spent/bought (unset on rows written before workspace credits).
    actorUserId: v.optional(v.id("users")),
    delta: v.number(),
    reason: v.union(
      v.literal("purchase"),
      v.literal("spend"),
      v.literal("refund"),
    ),
    // purchase: paymentOrders id (legacy rows: payment id);
    // spend/refund: the AI requestId.
    ref: v.optional(v.string()),
    createdAt: v.number(),
  })
    .index("by_user_and_createdAt", ["userId", "createdAt"])
    .index("by_workspace_and_createdAt", ["workspaceId", "createdAt"])
    .index("by_ref", ["ref"]),
  // Seeded from SEED_CREDIT_PACKS; admins edit price/active.
  creditPacks: defineTable({
    key: v.string(),
    credits: v.number(),
    priceCents: v.number(),
    active: v.boolean(),
  }).index("by_key", ["key"]),
  // One-time purchases (credits.buyPack). The webhook fulfils the order
  // with the price/credits snapshotted here, never the checkout metadata.
  paymentOrders: defineTable({
    userId: v.id("users"),
    workspaceId: v.optional(v.id("workspaces")),
    type: v.literal("credit_pack"),
    packKey: v.string(),
    productName: v.string(),
    credits: v.number(),
    amountCents: v.number(),
    currency: v.literal("USD"),
    status: v.union(
      v.literal("pending"),
      v.literal("paid"),
      v.literal("failed"),
      v.literal("expired"),
    ),
    provider: v.literal("snap"),
    providerCheckoutId: v.optional(v.string()),
    providerPaymentId: v.optional(v.string()),
    createdAt: v.number(),
    paidAt: v.optional(v.number()),
  })
    .index("by_userId_and_createdAt", ["userId", "createdAt"])
    .index("by_status_and_createdAt", ["status", "createdAt"])
    .index("by_providerCheckoutId", ["providerCheckoutId"])
    .index("by_providerPaymentId", ["providerPaymentId"]),
  // Admin overrides of DEFAULT_CREDIT_COSTS; a feature without a row
  // costs its default.
  creditCosts: defineTable({
    feature: v.string(),
    cost: v.number(),
  }).index("by_feature", ["feature"]),

  // Documents live inside a workspace. Ownership + read/write access is
  // resolved through workspaceMembers with roles (viewer / editor /
  // admin). `userId` is retained as the creator for audit + display
  // (e.g. "created by Alice"), but authorization goes through the
  // workspace, not this field.
  //
  // `workspaceId` is optional to allow a zero-downtime backfill: rows
  // created before Phase 3 land with the field unset and get filled in
  // by ensurePersonalWorkspaceAndBackfill on the owner's next request.
  // Once the backfill is confirmed done in prod, this can be tightened
  // to required.
  documents: defineTable({
    userId: v.id("users"),
    workspaceId: v.optional(v.id("workspaces")),
    title: v.string(),
    contentJson: v.string(),
    updatedAt: v.number(),
    // Academic project this document belongs to (a project can hold
    // a proposal, literature review, thesis, ...). The project's own
    // `documentId` stays its main/companion document.
    projectId: v.optional(v.id("academicProjects")),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_updated", ["userId", "updatedAt"])
    .index("by_workspace_and_updated", ["workspaceId", "updatedAt"])
    .index("by_project", ["projectId"]),

  // A shared surface for one-or-more users. Every user has at least one
  // "personal" workspace (auto-created on first document interaction);
  // additional workspaces are created explicitly for team use.
  workspaces: defineTable({
    name: v.string(),
    ownerUserId: v.id("users"),
    personal: v.boolean(),
    // Workspace-level AI instructions prepended to every rewrite +
    // chat request from this workspace. Capped at 2000 chars in code
    // so a runaway prompt can't blow past provider context limits.
    systemPrompt: v.optional(v.string()),
    // Optional link to an institutional organization (Phase 9.3.1).
    // Personal + team workspaces leave this unset; university /
    // classroom workspaces set it so faculty and supervisors can
    // roll up analytics + policy across all child workspaces.
    organizationId: v.optional(v.id("organizations")),
  })
    .index("by_owner", ["ownerUserId"])
    .index("by_organization", ["organizationId"]),

  // Institutional container for a university / school / classroom
  // deployment (Phase 9.3.1). Sits ABOVE workspaces — one org owns
  // many workspaces (e.g. one workspace per student, one per class
  // assignment). Organizations exist to give faculty + supervisors
  // a stable identity to roll analytics + policy up to; regular
  // team workspaces don't need an org row.
  organizations: defineTable({
    name: v.string(),
    // Short identifier used in URLs / invite emails. Optional so
    // orgs can be created without one; enforced-unique in code
    // via the `by_slug` index + a `.unique()` guard.
    slug: v.optional(v.string()),
    /** Domain (e.g. "harvard.edu") the org auto-claims membership
     *  for. If set, users signing up with an email matching this
     *  domain are auto-added as a `student`. */
    emailDomain: v.optional(v.string()),
    /** Free-form AI system prompt applied to every workspace under
     *  this org (stacked BEFORE the workspace's own systemPrompt).
     *  University-branded prompts (citation style, tone, honor
     *  code) go here. Capped at 2000 chars in code. Consumed by
     *  `convex/ai/context.ts`. */
    systemPrompt: v.optional(v.string()),
    createdBy: v.id("users"),
    /** Denormalized counts kept up-to-date by every mutation that
     *  changes membership or attaches/detaches a workspace. Lets
     *  `listMine` render totals without a per-org O(N) scan and
     *  avoids the silent `.take(500)` cap for large universities.
     *  Optional so pre-9.3.1 legacy rows still validate. */
    memberCount: v.optional(v.number()),
    workspaceCount: v.optional(v.number()),
  })
    .index("by_slug", ["slug"])
    .index("by_domain", ["emailDomain"]),

  // Membership + role inside an organization. Distinct from
  // `workspaceMembers` because an org member (say a supervisor)
  // gains access to every workspace under the org WITHOUT needing
  // an explicit workspaceMembers row per workspace.
  //
  //   student     → own workspace(s) inside the org; read-only
  //                 access to shared class resources
  //   faculty     → create + manage workspaces under the org;
  //                 read all student workspaces they own the
  //                 assignment for
  //   supervisor  → read-only across ALL workspaces in the org
  //                 (thesis supervisors, program directors)
  //   orgAdmin    → full control: manage members, org settings,
  //                 delete
  organizationMembers: defineTable({
    organizationId: v.id("organizations"),
    userId: v.id("users"),
    role: v.union(
      v.literal("student"),
      v.literal("faculty"),
      v.literal("supervisor"),
      v.literal("orgAdmin"),
    ),
    invitedBy: v.optional(v.id("users")),
  })
    .index("by_organization", ["organizationId"])
    .index("by_user", ["userId"])
    .index("by_organization_and_user", ["organizationId", "userId"]),

  // Classroom-style assignment (Phase 9.3.2). One row per assignment
  // a faculty member creates inside an org. Students get their own
  // child workspace (recorded in `studentAssignments`) copied from
  // the optional template document, so faculty can see per-student
  // work without giving every student write access to a shared doc.
  assignments: defineTable({
    organizationId: v.id("organizations"),
    ownerUserId: v.id("users"),
    title: v.string(),
    description: v.optional(v.string()),
    /** Unix ms deadline; UI displays "due in N days". */
    dueDate: v.optional(v.number()),
    /** Optional template doc that gets cloned into each student's
     *  workspace on `addStudent`. */
    templateDocumentId: v.optional(v.id("documents")),
    createdAt: v.number(),
    /** Denormalized student count maintained by addStudent /
     *  removeStudent. Prevents the per-assignment N+1 that
     *  `listForOrganization` would otherwise hit for every list
     *  render. Optional so pre-9.3.2-fix rows still validate; the
     *  hydrate helper falls back to a live count when missing. */
    studentCount: v.optional(v.number()),
  })
    .index("by_organization", ["organizationId"])
    .index("by_owner", ["ownerUserId"])
    .index("by_organization_and_created", ["organizationId", "createdAt"]),

  // One row per (assignment × student), recording the child workspace
  // that holds the student's work. Faculty read this row via the
  // effective-role composition in `workspaces.requireWorkspaceRole`
  // to grant them access to every student workspace under their
  // assignments without needing per-workspace membership rows.
  studentAssignments: defineTable({
    assignmentId: v.id("assignments"),
    organizationId: v.id("organizations"),
    studentUserId: v.id("users"),
    /** The child workspace auto-provisioned when the student was
     *  added. Deleting the assignment does NOT delete these
     *  workspaces — students keep their own copies. */
    workspaceId: v.id("workspaces"),
    /** The cloned template document (or a fresh empty one) inside
     *  the child workspace. */
    documentId: v.optional(v.id("documents")),
    status: v.union(
      v.literal("assigned"),
      v.literal("in-progress"),
      v.literal("submitted"),
      v.literal("graded"),
    ),
    submittedAt: v.optional(v.number()),
  })
    .index("by_assignment", ["assignmentId"])
    .index("by_student", ["studentUserId"])
    .index("by_assignment_and_student", ["assignmentId", "studentUserId"])
    .index("by_workspace", ["workspaceId"]),

  // Role each user has inside a workspace.
  //   viewer  → read documents + versions
  //   editor  → read + create/update documents + versions
  //   admin   → editor + manage members and delete the workspace
  // The unique (workspaceId, userId) shape is enforced by the code path,
  // not the schema — Convex has no built-in unique constraint. The
  // by_workspace_and_user index makes the check O(log n).
  workspaceMembers: defineTable({
    workspaceId: v.id("workspaces"),
    userId: v.id("users"),
    role: v.union(
      v.literal("viewer"),
      v.literal("editor"),
      v.literal("admin"),
    ),
    invitedBy: v.optional(v.id("users")),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_user", ["userId"])
    .index("by_workspace_and_user", ["workspaceId", "userId"]),

  // Outstanding invitations to a workspace. Rows are consumed by
  // `acceptInvitation` (moves to `workspaceMembers`) or discarded
  // by `declineInvitation` / `revokeInvitation` / TTL expiry. Email
  // is stored lowercased so lookups are case-insensitive.
  //
  // Uniqueness on (workspaceId, email): Convex has no unique-index
  // primitive, so the `invite` mutation reads `.unique()` on
  // `by_workspace_and_email` before inserting. Convex mutations
  // execute serially per document set under OCC — two concurrent
  // `invite` calls for the same pair conflict on the read-set and
  // one retries against the freshly-inserted row, taking the patch
  // branch instead of a second insert. The `expiresAt` index also
  // powers the nightly TTL sweep.
  workspaceInvitations: defineTable({
    workspaceId: v.id("workspaces"),
    email: v.string(),
    role: v.union(
      v.literal("viewer"),
      v.literal("editor"),
      v.literal("admin"),
    ),
    invitedBy: v.id("users"),
    createdAt: v.number(),
    /** UTC ms after which the invitation is invalid. Server checks
     *  on accept; the UI hides expired rows. */
    expiresAt: v.number(),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_email", ["email"])
    .index("by_workspace_and_email", ["workspaceId", "email"])
    .index("by_expiresAt", ["expiresAt"]),

  // Pending invitations into an organization — the org mirror of
  // `workspaceInvitations`. Created by `organizations.inviteMember`
  // and by `assignments.addStudent` (with `assignmentId` set) for
  // anyone who isn't already an org member; the invitee must accept
  // before any membership / submission workspace is created. Email
  // stored lowercased.
  organizationInvitations: defineTable({
    organizationId: v.id("organizations"),
    email: v.string(),
    role: v.union(
      v.literal("student"),
      v.literal("faculty"),
      v.literal("supervisor"),
      v.literal("orgAdmin"),
    ),
    /** Set by addStudent: accepting also enrolls the invitee in
     *  this assignment (provisions their submission workspace). */
    assignmentId: v.optional(v.id("assignments")),
    invitedBy: v.id("users"),
    createdAt: v.number(),
    expiresAt: v.number(),
  })
    .index("by_organization", ["organizationId"])
    .index("by_email", ["email"])
    .index("by_organization_and_email", ["organizationId", "email"])
    .index("by_assignment", ["assignmentId"])
    .index("by_expiresAt", ["expiresAt"]),

  // Per-user AI personalisation. Feeds every rewrite + chat request
  // with the user's role, academic level, preferred tone, document
  // type, and free-form custom instructions. Optional across the
  // board — a fresh user starts with nothing set, and the AI falls
  // back to generic behaviour until they configure it.
  writingProfiles: defineTable({
    userId: v.id("users"),
    role: v.optional(v.string()),
    academicLevel: v.optional(
      v.union(
        v.literal("high-school"),
        v.literal("undergrad"),
        v.literal("masters"),
        v.literal("phd"),
        v.literal("professional"),
      ),
    ),
    defaultTone: v.optional(
      v.union(
        v.literal("professional"),
        v.literal("casual"),
        v.literal("academic"),
        v.literal("friendly"),
        v.literal("confident"),
        v.literal("concise"),
      ),
    ),
    documentType: v.optional(
      v.union(
        v.literal("essay"),
        v.literal("memo"),
        v.literal("report"),
        v.literal("thesis"),
        v.literal("blog"),
        v.literal("email"),
        v.literal("other"),
      ),
    ),
    customInstructions: v.optional(v.string()),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  // User- or workspace-uploaded files (PDF, DOCX). Convex file
  // storage holds the actual bytes; this row records metadata + the
  // processing pipeline status. Every file is scoped to a workspace
  // so members share and access is gated by workspace role. A
  // successful processing pass populates one or more researchSources
  // rows with extracted text so the AI context builder can pull
  // them in.
  files: defineTable({
    workspaceId: v.id("workspaces"),
    userId: v.id("users"), // uploader (audit)
    storageId: v.id("_storage"),
    name: v.string(),
    contentType: v.string(),
    size: v.number(),
    // Processing pipeline state — see convex/files.ts + ai/fileProcess.ts.
    //   pending  → just uploaded, waiting for extraction to run
    //   processing → extraction started
    //   done     → text extracted, researchSources created
    //   failed   → extraction failed; check errorMessage
    processingStatus: v.union(
      v.literal("pending"),
      v.literal("processing"),
      v.literal("done"),
      v.literal("failed"),
    ),
    errorMessage: v.optional(v.string()),
    extractedChars: v.optional(v.number()),
    // If processing landed one or more researchSources rows, we
    // record the count here so the UI can link back.
    sourceCount: v.optional(v.number()),
    updatedAt: v.number(),
  })
    // by_workspace_and_updated's `workspaceId` prefix already covers
    // any query that filters solely on workspaceId, so no separate
    // by_workspace index is needed.
    .index("by_workspace_and_updated", ["workspaceId", "updatedAt"])
    .index("by_user", ["userId"])
    .index("by_storage", ["storageId"]),

  // Comment threads attached to inline text ranges via a per-thread
  // `threadId` that also lives on the ProseMirror `comment` mark.
  // The mark is the anchor; the thread body lives here so multiple
  // replies don't bloat the doc JSON.
  commentThreads: defineTable({
    // Optional so legacy user-owned documents (no workspace) can
    // still carry comments. When we later add a workspace-scoped
    // listing query, it MUST filter for `workspaceId !== undefined`
    // or fall back to the document-scoped index — otherwise these
    // legacy rows won't appear.
    workspaceId: v.optional(v.id("workspaces")),
    documentId: v.id("documents"),
    threadId: v.string(),
    createdBy: v.id("users"),
    createdAt: v.number(),
    resolvedAt: v.optional(v.number()),
    resolvedBy: v.optional(v.id("users")),
    /** Snapshot of the annotated text at comment time — helpful
     *  when the underlying range drifts. */
    quote: v.optional(v.string()),
    /** Optional workspace-member assignee. Nullable so a thread
     *  can be unassigned; setting it fires a notification. */
    assignedTo: v.optional(v.id("users")),
    messages: v.array(
      v.object({
        authorId: v.id("users"),
        body: v.string(),
        createdAt: v.number(),
      }),
    ),
  })
    .index("by_document", ["documentId"])
    .index("by_document_and_thread", ["documentId", "threadId"])
    // Added Phase 9.1 for the team-analytics query: without this the
    // rollup falls back to `by_document` with a post-scan workspace
    // filter, which reads across the entire deployment.
    .index("by_workspace_and_created", ["workspaceId", "createdAt"]),

  // Per-user notification feed. Rows are created by the comments /
  // mentions / assignment mutations; the notifications header
  // reads them via `by_user_and_created` for a chronological feed
  // and `by_user_unread` for the badge count.
  notifications: defineTable({
    userId: v.id("users"),
    kind: v.union(
      v.literal("mention"),
      v.literal("comment"),
      v.literal("comment_reply"),
      v.literal("assignment"),
    ),
    /** ID of the actor who caused the notification (`@` author,
     *  comment replier, assigner). */
    actorId: v.id("users"),
    documentId: v.id("documents"),
    workspaceId: v.optional(v.id("workspaces")),
    /** Optional pointer at the comment thread the notification
     *  came from. Absent for mention notifications since mentions
     *  live in the doc, not in a thread. */
    threadRowId: v.optional(v.id("commentThreads")),
    /** Short human snippet the header dropdown renders directly. */
    preview: v.string(),
    readAt: v.optional(v.number()),
  })
    .index("by_user_and_created", ["userId"])
    .index("by_user_unread", ["userId", "readAt"]),

  // Inline images embedded directly in a document body. Distinct from
  // `files` because these aren't research sources — they're page
  // content — and don't participate in the extraction pipeline. We
  // still track them per-document so a future sweeper can GC storage
  // when a document is deleted or an image is removed from its body.
  editorImages: defineTable({
    documentId: v.id("documents"),
    workspaceId: v.optional(v.id("workspaces")),
    userId: v.id("users"),
    storageId: v.id("_storage"),
    contentType: v.string(),
    size: v.number(),
  })
    .index("by_document", ["documentId"])
    .index("by_storage", ["storageId"]),

  // Citation-ready records: one row per citable source. For files,
  // that's the file itself (title = filename, other metadata blank
  // until the user fills it in). For external search hits, the row
  // holds full CSL-ish metadata. The bulk extracted text from files
  // lives in `fileChunks` — this table stays lean so the citations
  // renderer isn't loading megabytes of paragraph text every render.
  researchSources: defineTable({
    ...researchMetadataFields,
    sourceKey: v.optional(v.string()),
    identityVersion: v.optional(v.number()),
    workspaceId: v.id("workspaces"),
    documentId: v.optional(v.id("documents")),
    userId: v.id("users"),
    title: v.string(),
    url: v.optional(v.string()),
    // Short summary content — abstract for external providers, first
    // paragraph of extracted text for files. Never the full text.
    content: v.string(),
    // Link to the underlying uploaded file when this record was
    // created by the file-processing pipeline. undefined for
    // externally-fetched or manually-created sources.
    fileId: v.optional(v.id("files")),

    // Citation metadata (CSL-JSON-ish flattened). All optional; the
    // citation engine renders what's present.
    authors: v.optional(v.array(v.string())),
    year: v.optional(v.number()),
    doi: v.optional(v.string()),
    journal: v.optional(v.string()),
    publisher: v.optional(v.string()),
    volume: v.optional(v.string()),
    issue: v.optional(v.string()),
    pages: v.optional(v.string()),
    origin: v.optional(
      v.union(
        v.literal("upload"),
        v.literal("crossref"),
        v.literal("openalex"),
        v.literal("arxiv"),
        v.literal("semantic-scholar"),
        v.literal("manual"),
      ),
    ),
    updatedAt: v.number(),
  })
    .index("by_workspace", ["workspaceId"])
    .index("by_document", ["documentId"])
    .index("by_file", ["fileId"])
    // DOI dedup is per-workspace; a global by_doi read scanned every
    // workspace's copy of a popular paper.
    .index("by_workspace_and_doi", ["workspaceId", "doi"])
    .index("by_workspace_document_identityVersion", ["workspaceId", "documentId", "identityVersion"])
    .index("by_workspace_document_origin_externalId", ["workspaceId", "documentId", "origin", "externalId"])
    .index("by_workspaceId_and_documentId_and_sourceKey", ["workspaceId", "documentId", "sourceKey"])
    .index("by_workspaceId_and_documentId_and_doi", ["workspaceId", "documentId", "doi"])
    // Used by the privacy delete-cascade to find manually-created
    // researchSources (fileId undefined) owned by a user without a
    // full-table scan.
    .index("by_user", ["userId"]),

  // Academic writing projects. A project is a workspace-scoped
  // container that holds:
  //   - the writer's role/level/field context (used by AI prompts)
  //   - the research plan (title, questions, objectives, hypothesis)
  //   - requirements (target word count, required sources, sections)
  //   - guidelines (university / supervisor / custom AI instructions)
  //   - a link to the document being written (documentId)
  //
  // Every field except `title` is optional so users can create a
  // project stub and fill it in over time.
  academicProjects: defineTable({
    proposalDraft: v.optional(savedProposalDraft),
    defence: v.optional(defenceValidator),
    workspaceId: v.id("workspaces"),
    userId: v.id("users"), // owner (creator)
    // Link to the actual document being written. Set once the user
    // starts drafting; the AI outline generator populates it.
    documentId: v.optional(v.id("documents")),
    title: v.string(),
    status: v.union(
      v.literal("draft"),
      v.literal("in-progress"),
      v.literal("review"),
      v.literal("complete"),
      v.literal("archived"),
    ),

    // Role + academic context (feeds every AI action for this project).
    role: v.optional(v.string()),
    academicLevel: v.optional(
      v.union(
        v.literal("high-school"),
        v.literal("undergrad"),
        v.literal("masters"),
        v.literal("phd"),
        v.literal("professional"),
      ),
    ),
    fieldOfStudy: v.optional(v.string()),
    specialization: v.optional(v.string()),
    researchInterests: v.optional(v.array(v.string())),

    // Research design.
    researchTopic: v.optional(v.string()),
    researchQuestions: v.optional(v.array(v.string())),
    researchObjectives: v.optional(v.array(v.string())),
    researchHypothesis: v.optional(v.string()),
    startDate: v.optional(v.number()),
    endDate: v.optional(v.number()),
    methodology: v.optional(v.string()),

    // Requirements.
    documentType: v.optional(v.string()),
    targetWordCount: v.optional(v.number()),
    requiredSourceCount: v.optional(v.number()),
    sourceQualityNotes: v.optional(v.string()),
    requiredSections: v.optional(v.array(v.string())),

    // Instructions surfaced in the AI context preamble.
    universityGuidelines: v.optional(v.string()),
    supervisorInstructions: v.optional(v.string()),
    customInstructions: v.optional(v.string()),

    archivedAt: v.optional(v.number()),
    updatedAt: v.number(),
  })
    .index("by_workspace_and_updated", ["workspaceId", "updatedAt"])
    .index("by_user", ["userId"])
    .index("by_document", ["documentId"]),

  // A single project's outline. One row per logical section
  // (Introduction, Literature Review, etc.); nested via optional
  // parentId so users can express Chapter → Section trees.
  outlineSections: defineTable({
    ...approvalFields,
    projectId: v.id("academicProjects"),
    workspaceId: v.id("workspaces"),
    parentId: v.optional(v.id("outlineSections")),
    order: v.number(),
    title: v.string(),
    objective: v.optional(v.string()),
    targetWordCount: v.optional(v.number()),
    // AI-drafted or user-drafted content for this section. Stored
    // as plain text (Tiptap JSON goes into the parent document);
    // the section text is the "scratch" the AI produces before the
    // writer merges it into the main doc.
    generatedText: v.optional(v.string()),
    status: v.union(
      v.literal("outline"),
      v.literal("drafting"),
      v.literal("drafted"),
      v.literal("reviewed"),
    ),
    updatedAt: v.number(),
  })
    .index("by_project_and_order", ["projectId", "order"])
    .index("by_parent_and_order", ["parentId", "order"]),

  // Evidence graph: each row links a claim/passage in the project
  // to a research source. The `role` field distinguishes support
  // levels; the review analyzer flags claims with no evidence,
  // conflicting evidence, or research gaps.
  // A claim marked in a document (the `claim` Tiptap mark carries its
  // id). Evidence links through claimEvidence.claimId; a claim with no
  // "supporting" evidence is unsupported.
  claims: defineTable({
    workspaceId: v.id("workspaces"),
    documentId: v.id("documents"),
    userId: v.id("users"),
    text: v.string(),
  }).index("by_document", ["documentId"]),

  claimEvidence: defineTable({
    // Set for academic-project evidence; document claims use claimId.
    projectId: v.optional(v.id("academicProjects")),
    claimId: v.optional(v.id("claims")),
    workspaceId: v.id("workspaces"),
    sectionId: v.optional(v.id("outlineSections")),
    sourceId: v.id("researchSources"),
    claim: v.string(),
    role: v.union(
      v.literal("supporting"),
      v.literal("conflicting"),
      v.literal("gap"),
      v.literal("context"),
    ),
    quote: v.optional(v.string()),
    page: v.optional(v.string()),
    aiConfidence: v.optional(v.number()),
    notes: v.optional(v.string()),
  })
    .index("by_project", ["projectId"])
    .index("by_section", ["sectionId"])
    .index("by_source", ["sourceId"])
    .index("by_claim", ["claimId"]),

  // Final AI-generated review report. One row per review pass;
  // history is preserved so users can compare improvements over
  // time. `dimensions` holds per-axis scores + findings.
  projectReviews: defineTable({
    projectId: v.id("academicProjects"),
    workspaceId: v.id("workspaces"),
    createdBy: v.id("users"),
    overallScore: v.optional(v.number()),
    dimensions: v.array(
      v.object({
        dimension: v.string(),
        score: v.number(),
        findings: v.array(v.string()),
        suggestions: v.array(v.string()),
      }),
    ),
    summary: v.string(),
  }).index("by_project", ["projectId"]),

  // Bulk extracted text from user files. One row per chunk. The AI
  // context builder pulls from here (for text content) and from
  // researchSources (for citation metadata). Kept in a separate
  // table so the researchSources reads stay light and every
  // paragraph doesn't inflate the workspace-level list query.
  fileChunks: defineTable({
    fileId: v.id("files"),
    workspaceId: v.id("workspaces"),
    // Copy of the parent researchSources row's id so the AI context
    // builder can attribute chunks back to a citable source without
    // a second query per chunk.
    sourceId: v.id("researchSources"),
    chunkIndex: v.number(),
    // Chunk text, capped at ~8000 chars per row.
    content: v.string(),
  })
    .index("by_file_and_chunk", ["fileId", "chunkIndex"])
    .index("by_workspace", ["workspaceId"])
    .index("by_source", ["sourceId"]),

  // AI Assistant chat conversations. Each user has zero or more
  // conversations, each with an ordered list of messages. Messages
  // live in their own table so a long chat doesn't rewrite the whole
  // conversation row on every reply (per convex/_generated/ai/guidelines
  // rules on unbounded arrays inside documents).
  conversations: defineTable({
    userId: v.id("users"),
    title: v.string(),
    updatedAt: v.number(),
  })
    .index("by_user", ["userId"])
    .index("by_user_and_updated", ["userId", "updatedAt"]),

  chatMessages: defineTable({
    requestId: v.optional(v.string()),
    conversationId: v.id("conversations"),
    userId: v.id("users"), // author (user's own userId for role=user; owner for role=assistant)
    role: v.union(v.literal("user"), v.literal("assistant")),
    content: v.string(),
    model: v.optional(v.string()),
    inputTokens: v.optional(v.number()),
    outputTokens: v.optional(v.number()),
  })
    // Convex auto-appends `_creationTime` to every index, so a
    // single `by_conversation` index gives us both membership
    // lookups and chronological ordering. Kept the historical name
    // as an alias in code (`listMessages` still calls
    // `by_conversation_and_time` since it reads-order-desc).
    .index("by_conversation", ["conversationId"]),

  // Point-in-time snapshots of a document. Autosnapshot fires from
  // `documents.updateContent` (throttled to at most one per N minutes),
  // and users can create manual snapshots or restore from any past one.
  // `source` records how the snapshot was born so the History UI can
  // label rows and users can spot restore checkpoints.
  versions: defineTable({
    documentId: v.id("documents"),
    userId: v.id("users"),
    title: v.string(),
    contentJson: v.string(),
    source: v.union(
      v.literal("auto"),
      v.literal("manual"),
      v.literal("restore-checkpoint"),
    ),
    label: v.optional(v.string()),
  })
    // Single index — Convex appends `_creationTime`, so this covers
    // both membership lookups and chronological order.
    .index("by_document", ["documentId"]),

  // Live cursor of each user in a document (convex/presence.ts),
  // overwritten as the caret moves. `version` is the prosemirror-sync
  // version the positions refer to. Rows idle for a day are swept by a
  // cron (covers deleted documents and accounts too).
  cursors: defineTable({
    documentId: v.id("documents"),
    userId: v.id("users"),
    anchor: v.number(),
    head: v.number(),
    version: v.number(),
    updatedAt: v.number(),
  })
    .index("by_documentId_and_userId", ["documentId", "userId"])
    .index("by_updatedAt", ["updatedAt"]),
});
