# SomVerba AI Implementation Plan

> Status legend: `[x]` shipped · `[~]` partially shipped · `[ ]` not started.
> Last updated to match commit `13799ca` on `dev`.

## Goal

Build a focused web MVP for AI-assisted writing before expanding into research,
browser extensions, collaboration, and billing.

## Phase 0: Foundation (COMPLETE)

Everything a user can currently touch, sign up for, and log into. This layer
was not in the original phasing but shipped alongside the marketing push.

- [x] Marketing site (landing, about, contact, `/extension`, pricing, FAQ, CTA)
- [x] Design system: green primary + light-only palette, DM Sans, motion
      scroll-in animations, shadcn `sonner` toasts
- [x] Convex backend scaffolding (`schema.ts`, `auth.ts`, `auth.config.ts`,
      `http.ts`, `users.ts`, `extension.ts`, `rateLimiter.ts`, `convex.config.ts`)
- [x] `@convex-dev/auth` wired via Next 16 `src/proxy.ts`
- [x] Sign in / sign up with email + password, Google OAuth, GitHub OAuth
- [x] Email OTP verification on signup (`/auth/verify-email`, Resend)
- [x] Password reset with 6-digit OTP (`/auth/forgot-password` →
      `/auth/reset-password`, Resend)
- [x] Signup requires: name, email, phone number (**required + unique**, 180+
      country picker with dial-code prefix, E.164 format), password
- [x] Toast-based validation (no inline error text; form height stays fixed)
- [x] Protected `/dashboard` route (placeholder cards; needs Phase 2 editor)
- [x] Extension shell (Plasmo, MV3) with connect gate / home / research /
      settings views
- [x] Extension ↔ web session bridge: `chrome.runtime.sendMessage` handoff
      + copy-paste fallback
- [x] Extension tokens: SHA-256 hashed at rest, indexed by hash, 30-day TTL,
      **rate-limited mint** (5 per 10 min per user), revoked on web sign-out
- [x] Testing stack: `convex-test` + `vitest` + `@edge-runtime/vm`, 10 tests
      passing
- [x] `.env.example` at root / website / extension documenting every secret
- [x] Broadened `.gitignore` (nested `node_modules`, `.plasmo`, `build/`, etc.)

## Phase 1: Core Writing AI (COMPLETE)

- [x] LLM provider chosen: **Anthropic Claude Haiku 4.5**
      (`claude-haiku-4-5-20251001`), env var `ANTHROPIC_API_KEY`
- [x] Provider-neutral interface in `convex/ai/providers.ts`
      (`generateText({ system, prompt, maxTokens, model? })`) —
      OpenAI/OSS providers can slot in behind the same signature
- [x] Rewrite engine (`convex/ai/rewrite.ts`) with seven intents:
      `improve`, `rewrite`, `fix`, `shorten`, `expand`, `tone`, `ask`.
      Accepts session auth OR extension token. Rate-limited per user
      (30 calls / 10 min).
- [x] `aiRequests` table tracks feature / model / input+output tokens /
      latency / status for every call. Indexed by user.
- [x] Extension popup wired to real backend — mocked 650ms setTimeout
      is gone. Real errors surface in a red card ("rate limit",
      "extension session expired", missing API key, etc.).
- [x] "Replace" button in the popup actually replaces the selection in
      the active tab (input / textarea / contenteditable).
- [x] Grammar & clarity engine (`convex/ai/grammar.ts`) returns a
      structured `issues[]` array with original / suggestion /
      explanation / category. Same auth + quota gate as rewrite.
- [x] Tiptap editor (`components/editor/document-editor.tsx`) mounted at
      `/dashboard/[docId]`. Debounced autosave (800 ms for content,
      500 ms for title) writes to the new `documents` table via
      `documents.updateContent`. Save indicator + delete button in the
      toolbar.
- [x] Suggestion popover in the editor: BubbleMenu on selection with
      Improve / Fix / Rewrite / Shorten. Result appears in an
      accept/reject panel below the editor. Suggestions never mutate
      the document until Accept is clicked.
- [x] Usage dashboard: `users.myUsage` returns plan + this-month
      counters + limits in one query. `UsageCard` on `/dashboard`
      shows plan name, small + large meters, and a warning tint when
      >= 80% of quota.
- [x] Multi-plan admin surface (`/admin`) already lets you change every
      quota, model, and allowed intent per plan (Phase 4 preview).

## Phase 2: Editor Vertical Slice (COMPLETE)

- [x] Tiptap features: headings, lists, links, tables, text decorations
      — StarterKit v3 (with inline Link + Underline config), TextAlign,
      Table (+ row/cell/header). Formatting toolbar with headings, marks,
      alignment, lists, link popover (http/https validated), table insert
      + row/col operations, undo/redo.
- [x] Selected-text AI actions (call Phase 1 engines) — AI tab of the
      right-side panel offers Improve / Fix / Rewrite / Shorten on the
      current selection, plus tone + ask via the extension flow.
- [x] Suggestion popups with accept/reject behaviour — active suggestion
      renders in the AI tab with Accept / Reject; grammar issues render
      in the Grammar tab with per-issue Apply / Dismiss and preserve
      marks + sequential matching on apply.
- [x] Zustand for local UI state; Convex for document + server state —
      `stores/ui.ts` persists editor panel open + active tab in
      localStorage with SSR-safe hydration in `AppShell`; focus mode
      lives in-memory only.
- [x] Document tables: `documents`, `versions`, ownership + indexes —
      documents with `by_user_and_updated`, versions with
      `by_document_and_time` and source enum (auto / manual /
      restore-checkpoint). Throttled autosnapshot, prune policy, cascade
      delete, restore leaves a checkpoint. Preview via Tiptap
      `generateHTML` + word-level diff vs current draft.

## Phase 3: Convex Foundation (COMPLETE)

Auth + identity mapping already done in Phase 0. Remaining:

- [x] `workspaces`, `documents`, `versions`, `aiRequests`, `usage` tables —
      new `workspaces` + `workspaceMembers` tables joined the existing
      four. Documents gained an optional `workspaceId` with a
      `by_workspace_and_updated` index; legacy pre-Phase-3 rows are
      backfilled into the owner's personal workspace on first access.
- [x] Role-based access control (viewer / editor / admin) —
      `ROLE_ORDER` + `roleAtLeast` in `convex/workspaces.ts`, wired
      through `requireDocumentRole` / `requireWorkspaceRole`. Documents
      and versions gate reads by viewer, writes by editor. Workspace
      admin ops gate on admin with a last-admin guard.
- [x] Bounded queries + composite indexes for every list — audited
      every `.collect()` / `.take()`; capped `workspaces.listMembers`
      at 500, replaced the "other admin exists" scan with `.first()`,
      confirmed all list queries use a `.withIndex(...)`.
- [x] Server-side authorization on every mutation — documents,
      versions, and workspace mutations each call `requireUser` /
      `requireDocumentRole` / `requireWorkspaceRole` before writing.
      Extension token queries verify tokens; admin surface uses the
      existing `requireAdmin` helper.
- [x] Continued adherence to `convex/_generated/ai/guidelines.md` —
      indexes named `by_<field>_and_<field>` in order, no unbounded
      arrays on documents, no user identifiers accepted as args for
      authorization.

## Phase 4: AI Layer

- [x] Provider-neutral interface (**seeded in Phase 1**)
- [ ] Generation, rewriting, analysis, streaming implementations
- [ ] Prompt versioning + model configuration in code
- [ ] Track input tokens, output tokens, feature, model, estimated cost per
      request in `aiRequests`
- [ ] Quotas, rate limits, retries, failure states (extends existing
      `@convex-dev/rate-limiter` setup used for extension tokens)
- [ ] Grammar and rewrite engines shipped first, then tone, then chat

## Phase 5: Files and Research

- [ ] Signed object-storage uploads (PDF, DOCX) via Convex file storage
- [ ] Asynchronous processing jobs
- [ ] Extract text, chunk content, generate embeddings
- [ ] Research search through server-side actions
      (Semantic Scholar, Crossref, OpenAlex, arXiv)
- [ ] Store verified sources before generating citations
- [ ] Support APA, MLA, IEEE, and Chicago formats

## Phase 6: SaaS Operations

- [ ] Confirm billing provider (Stripe) and webhook contract
- [ ] Plans, subscriptions, AI credits, feature limits (pricing already shown
      in marketing at `/#pricing`)
- [ ] Admin user, subscription, usage, and system controls
- [ ] Product + AI usage analytics
- [ ] Privacy, export, deletion, and abuse-monitoring workflows

## Phase 7: Expansion

Note: the browser extension **shell** was built out of order — session
bridge, auth, and popup UI already exist. What remains:

- [~] Plasmo browser extension as a separate client (shell shipped in
      Phase 0; AI actions still mocked)
- [ ] Text selection + contenteditable field integrations
- [ ] Gmail, Google Docs, Notion, LinkedIn integrations, incrementally
- [ ] Comments, collaboration, presence — after the single-user workflow is
      stable

## Validation Checklist

- [x] Type checking + linting pass (`bun run lint`)
- [x] Production web build succeeds (`bun run build`, 11 routes + proxy)
- [x] Convex function + authorization tests pass (`bun run test`, 10/10)
- [ ] AI actions handle loading, streaming, errors, and retries
- [ ] Suggestions never overwrite text without user confirmation
- [ ] Usage limits cannot be bypassed client-side
      (currently only extension token mint is rate-limited)
- [ ] Uploaded files are access-controlled
- [ ] Citations originate from verified source records
