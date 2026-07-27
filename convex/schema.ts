import { defineSchema, defineTable } from "convex/server";
import { authTables } from "@convex-dev/auth/server";
import { v } from "convex/values";

export default defineSchema({
  ...authTables,

  extensionTokens: defineTable({
    userId: v.id("users"),
    tokenHash: v.string(),
    expiresAt: v.number(),
  })
    .index("by_hash", ["tokenHash"])
    .index("by_user", ["userId"]),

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
  }).index("by_user", ["userId"]),

  // Admin-editable plan configuration. Nothing about pricing/quotas/models
  // is hard-coded in application source — seed defaults land in this
  // table on first run and admins edit rows via /admin.
  plans: defineTable({
    key: v.string(), // "free" | "pro" | "academic"
    displayName: v.string(),
    monthlyQuotaSmall: v.number(), // fast/cheap actions per month
    monthlyQuotaLarge: v.number(), // premium actions per month (0 = disabled)
    maxInputChars: v.number(), // largest single request allowed
    smallThresholdChars: v.number(), // <= this length → small tier
    smallModel: v.string(), // e.g. "gemini-2.5-flash"
    largeModel: v.string(), // e.g. "gemini-2.5-pro"
    allowedIntents: v.array(v.string()),
  }).index("by_key", ["key"]),

  // Which plan a user is on. Absence of a row = "free".
  userSubscriptions: defineTable({
    userId: v.id("users"),
    planKey: v.string(),
    since: v.number(),
  }).index("by_user", ["userId"]),

  // Monthly usage counters per user, per tier. O(1) lookup by (user, month).
  usage: defineTable({
    userId: v.id("users"),
    monthYear: v.string(), // "2026-07"
    smallCount: v.number(),
    largeCount: v.number(),
  }).index("by_user_and_month", ["userId", "monthYear"]),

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
  })
    .index("by_user", ["userId"])
    .index("by_user_and_updated", ["userId", "updatedAt"])
    .index("by_workspace_and_updated", ["workspaceId", "updatedAt"]),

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
  }).index("by_owner", ["ownerUserId"]),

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

  // Citation-ready records: one row per citable source. For files,
  // that's the file itself (title = filename, other metadata blank
  // until the user fills it in). For external search hits, the row
  // holds full CSL-ish metadata. The bulk extracted text from files
  // lives in `fileChunks` — this table stays lean so the citations
  // renderer isn't loading megabytes of paragraph text every render.
  researchSources: defineTable({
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
    .index("by_doi", ["doi"]),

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
});
