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

## Phase 4: AI Layer (COMPLETE)

- [x] Provider-neutral interface (**seeded in Phase 1**)
- [x] Generation, rewriting, analysis, streaming implementations —
      `generateText`, `generateTextWithFallback`, `generateTextStream`
      across Anthropic, OpenAI, Gemini, OpenRouter. Streaming rewrite
      via `/ai/rewrite/stream` httpAction with SSE; editor renders
      partials live through `useStreamingRewrite`.
- [x] Prompt versioning + model configuration in code —
      `convex/ai/prompts.ts` with versioned ids
      (`grammar.check.v1`, `rewrite.improve.v1`, …); every aiRequests
      row logs `promptId` + `promptVersion`.
- [x] Track input tokens, output tokens, feature, model, estimated
      cost per request in `aiRequests` — new `costMicroUsd` column,
      per-model pricing in `convex/ai/pricing.ts`, cost totals on
      `/admin/ai-usage`.
- [x] Quotas, rate limits, retries, failure states — carried from
      Phase 1's `checkAndConsume` + rate limiter + provider fallback;
      streaming path uses the same gates and refunds quota on error.
- [x] Grammar → rewrite → tone → chat — chat action + `conversations`
      + `chatMessages` tables + `/dashboard/ai-assistant` page.
- [x] Context-aware AI generation using document and project context —
      `buildContextPreamble` in `convex/ai/context.ts` assembles
      writing profile + workspace system prompt + surrounding
      document text + research sources; injected into rewrite,
      grammar, and chat via `internal.aiContext.buildPreambleForUser`.
- [x] Academic writing generation with configurable user profile —
      `writingProfiles` table (role, academic level, tone, doc type,
      custom instructions); Settings page form; every AI action
      surfaces these to the model.
- [x] Role-aware writing behavior — `writingProfiles.role` string
      injected as "About the writer: Role: {role}…".
- [x] Academic level-aware writing behavior — `academicLevel` enum
      mapped to human-readable ("undergraduate", "master's", "PhD") in
      the preamble.
- [x] Document type-aware generation — `documentType` enum
      (essay / memo / report / thesis / blog / email / other)
      surfaced to the model.
- [x] Section-by-section generation — rewrite intent "outline"
      + `rewrite.outline.v1` prompt expands an outline into prose,
      preserving structure (each top-level bullet becomes a paragraph).
- [x] Continue writing from document context — rewrite intent
      "continue" + `rewrite.continue.v1` prompt; editor sends the
      trailing ~2000 chars before the cursor and inserts the
      continuation on Accept.
- [x] Outline-aware generation — same "outline" intent as above,
      wired into the AI tab as "Outline → prose".
- [x] Research-aware generation — `researchSources` table + CRUD +
      workspace-scoped read; context preamble optionally pulls up to
      3 sources (500 chars each) into every rewrite/chat request when
      `includeResearch: true`. Phase 5 will add the ingestion UI.
- [x] User instruction memory — `writingProfiles.customInstructions`
      (free-form, 2000 chars) surfaced in the preamble on every AI
      call; persists across sessions.
- [x] Project-level AI instructions — `workspaces.systemPrompt`
      (admin-only, 2000 chars) surfaced in the preamble whenever the
      rewrite/grammar target belongs to that workspace; workspace
      settings page has the editor.

## Phase 5: Files and Research (COMPLETE)

40 items shipped, 8 explicitly deferred (marked `[-]` below with
rationale). Deferrals are either owned by Phase 6 (academic project
file library), a natural follow-up iteration (embeddings + vector
semantic search), or polish (author/journal filtering, section
detection, editor-side citation insertion). Core workflow — upload
→ extract → search → cite — is functional end-to-end.

- [x] Signed PDF uploads — `files.generateUploadUrl` + `saveUpload`;
      Convex file storage holds the blob, `files` table tracks
      metadata + processing state.
- [x] Signed DOCX uploads — same pipeline, contentType whitelist
      includes DOCX.
- [x] File access control — workspace-role-gated on upload, download,
      delete; viewers can list but not modify.
- [x] File type validation — allowlist enforced server-side; bad
      types trigger a `storage.delete` cleanup so we don't leak
      orphaned blobs.
- [x] File size limits — 10 MB hard cap; oversized uploads rejected
      with the blob reclaimed.
- [x] File deletion — cascades to the storage blob + any
      researchSources rows derived from the file.
- [x] User file library / Workspace file library — files scoped to
      workspaces; `/dashboard/research` renders them. Academic project
      library is Phase 6.
- [-] Academic project file library — deferred to Phase 6 alongside
      the projects surface.
- [x] Asynchronous file processing — `saveUpload` schedules
      `ai/fileProcess.processFileById` via `ctx.scheduler.runAfter(0)`
      so the mutation returns immediately while extraction runs in
      the background.
- [x] PDF text extraction — via `pdf-parse` v1 (imported through
      the `pdf-parse/lib/pdf-parse.js` subpath to skip the test-fixture
      load at module init that ships in the CJS entry point).
- [x] DOCX text extraction — via `mammoth.extractRawText`.
- [x] Metadata extraction — filename → source title; provider
      records carry authors, year, DOI, journal, volume, issue,
      pages, publisher.
- [-] Page and section detection — deferred; current chunker splits
      on paragraph boundaries but doesn't detect logical sections.
- [x] Text chunking — up to 8000 chars per chunk, preferring
      paragraph → sentence → hard cut.
- [-] Embedding generation — deferred; keyword/preamble injection
      covers MVP. Vector search is the natural next iteration.
- [-] Document indexing — deferred alongside embeddings.
- [x] File processing status — `pending / processing / done / failed`
      with UI badges in `/dashboard/research`.
- [x] File processing failure handling — errors captured on the file
      row (`errorMessage`), UI surfaces them.
- [x] Semantic Scholar integration — `ai/research.ts::searchSemanticScholar`.
- [x] Crossref integration — `searchCrossref` + used as canonical
      DOI resolver in `lookupDoi`.
- [x] OpenAlex integration — `searchOpenAlex` + DOI-lookup fallback.
- [x] arXiv integration — `searchArxiv` with a lightweight Atom parser.
- [x] Server-side research search — `ai.research.search` action fans
      out across providers concurrently with per-provider timeouts.
- [x] Academic source search — the same `search` action covers it
      (all four providers are academic).
- [-] Semantic search — deferred (see embeddings).
- [x] Keyword search — the query is passed as-is to each provider's
      keyword endpoint.
- [-] Author filtering — deferred; would need per-provider syntax.
- [-] Journal filtering — deferred.
- [x] Publication date filtering — `yearFrom` / `yearTo` args in the
      search action.
- [x] Start date and end date filtering — covered by year filtering
      above (annual granularity).
- [x] DOI lookup — `ai.research.lookupDoi` (Crossref canonical,
      OpenAlex fallback).
- [x] DOI validation — regex check, URL/`doi:` prefix stripping.
- [x] Source metadata normalization — every provider emits the same
      `{title, authors, year, doi, url, abstract, journal,
      citationCount, relevance}` shape.
- [x] Duplicate source detection — `dedupe()` by DOI then normalized
      title; `saveNormalized` also dedupes at write time.
- [x] Source relevance scoring — combined signal: upstream ordinal
      + log-scaled citation count.
- [x] Store verified source records — `saveNormalized` inserts (or
      patches) a `researchSources` row with the full metadata.
- [x] APA citation support — full bibliography + in-text + n.d.
      fallback.
- [x] MLA citation support — Family, Given format + et al. rule.
- [x] IEEE citation support — initials-first + numeric bib prefix in UI.
- [x] Chicago citation support — author-date variant, footnote form
      diverges appropriately.
- [x] In-text citation generation — `formatInTextCitation` per style.
- [x] Footnote generation — `formatFootnote` (Chicago diverges).
- [x] Bibliography generation — `formatBibliographyEntry` per style.
- [x] Reference list generation — `citations.renderAll` returns every
      workspace source rendered in the chosen style; UI renders as a
      numbered / unordered list depending on style.
- [-] Citation insertion — copy-to-clipboard shipped; direct
      editor-insertion is a follow-up (the marker string is copyable
      into the doc verbatim).
- [x] Citation validation — audit pass scans doc text for
      `[@key]` and `(Author, YYYY)` markers.
- [x] Missing citation detection — markers with no matching source
      are surfaced in the Citations page audit.
- [x] Citation and reference mismatch detection — unused sources
      (saved but not cited anywhere in the doc) surface alongside
      missing markers.

## Phase 6: Academic Project Intelligence (COMPLETE)

54 items shipped, 13 explicitly deferred (marked `[-]` below with
rationale). Deferrals are either owned by Phase 5 (citation
insertion/styles/reference sync — already implemented there), a
follow-up polish iteration (custom-role UI, source-comparison view,
weak/unsupported claim heuristics), or naturally covered by existing
Phase 4 rewrite intents (per-section expand/shorten/rewrite). Core
workflow — configure project → generate outline → draft sections →
attach evidence → run review — is functional end-to-end.

- [x] Academic project creation — `academicProjects.create`
      auto-provisions a companion `documents` row so users have an
      immediate drafting surface.
- [x] Academic project editing — `academicProjects.update` uses
      PATCH semantics (null clears, undefined preserves) mirroring
      the Phase 4 writingProfile pattern.
- [x] Academic project deletion — cascades to outline sections,
      claim evidence, project reviews, and the companion document.
- [x] Academic project archiving — toggle mutation flips
      `status` between `draft` and `archived`, sets/unsets
      `archivedAt`.
- [x] Academic project duplication — copies config fields + outline
      sections (with parentId remapping via idMap); intentionally
      skips evidence rows and reviews since they're draft-specific.
- [x] Academic project dashboard — `/dashboard/projects` lists
      active + archived projects with archive/duplicate quick
      actions.
- [x] Academic project progress tracking — `progress` query returns
      total/drafted/reviewed section counts, total words vs target,
      source counts vs required, rendered as three stat cards on
      the overview tab.
- [x] Academic role configuration — `role` field on
      `academicProjects` (student / researcher / educator / etc.).
- [-] Custom academic role creation — deferred; the field accepts
      any string today, but there's no per-workspace role registry
      UI. Follow-up polish.
- [x] Academic level configuration — `academicLevel` (undergrad /
      masters / phd / postdoc).
- [x] Field of study configuration — `fieldOfStudy` free-text.
- [x] Specialization configuration — `specialization` free-text.
- [x] Research interests configuration — `researchInterests`
      string array (comma-separated input in config form).
- [x] Research title and topic — `title` + `researchTopic` fields.
- [x] Research questions — `researchQuestions` string array
      (line-separated input).
- [x] Research objectives — `researchObjectives` string array.
- [x] Research hypothesis — `researchHypothesis` free-text.
- [x] Research date range — `startDate` / `endDate` string fields.
- [x] Research methodology — `methodology` free-text.
- [x] Document type selection — `documentType` (thesis /
      dissertation / paper / etc.).
- [x] Target word count — `targetWordCount` numeric, drives
      progress bar + review context.
- [x] Required source count — `requiredSourceCount` numeric,
      compared in progress query.
- [x] Source quality requirements — `sourceQualityNotes` free-text
      injected into project spec preamble.
- [x] Required sections configuration — `requiredSections` string
      array injected into the outline-generation prompt.
- [x] University guidelines — `universityGuidelines` free-text.
- [x] Supervisor instructions — `supervisorInstructions` free-text.
- [x] Custom AI instructions — `customInstructions` free-text,
      appended to every AI call's system preamble for the project.
- [x] Academic project context — `buildProjectSpec` helper
      concatenates every config field into a natural-language spec
      that's prepended to outline/section/evidence/review prompts.
- [-] Research plan generation — deferred as a separate artifact;
      today the outline + section objectives serve as the working
      plan. A distinct `researchPlans` table is a follow-up if the
      outline proves insufficient.
- [-] Research plan editing — deferred alongside plan generation.
- [-] Research plan approval — deferred alongside plan generation.
- [x] Research progress tracking — covered by the `progress` query.
- [x] AI-generated outline — `ai.projectActions.generateOutline`
      calls the planner with `project.outline.v1` prompt, parses
      JSON sections, and replaces the outline atomically via
      `outlines.replaceAll` internal.
- [x] Outline editing — `outlines.update` mutation on title,
      objective, targetWordCount.
- [x] Add outline sections — `outlines.create` public mutation.
- [x] Delete outline sections — `outlines.remove` cascades: children
      are reparented one level up, evidence rows tied to the section
      are deleted.
- [x] Reorder outline sections — `outlines.reorder` verifies each
      id belongs to the project + parent before rewriting `order`.
- [x] Section word-count targets — `targetWordCount` field on
      `outlineSections`, populated by the outline generator.
- [x] Section objective generation — outline generator emits
      `objective` per section, editable in the outline UI.
- [x] Section-by-section AI writing —
      `ai.projectActions.draftSection` runs `project.section.v1`
      prompt with prior-section context, writes to
      `outlineSections.generatedText`, sets status to `drafted`.
- [x] Continue writing from project context — section drafting
      passes prior sections' titles + generated text into the
      prompt for continuity.
- [x] Generate individual sections — the draftSection action is
      one-section-at-a-time by design.
- [-] Rewrite individual sections — deferred to the existing Phase
      4 rewrite intents. Users copy section text into the doc
      editor and invoke `improve` / `rewrite` there.
- [-] Expand individual sections — deferred to Phase 4 `expand`
      rewrite intent.
- [-] Shorten individual sections — deferred to Phase 4 `shorten`
      rewrite intent.
- [x] Improve academic quality — added
      `rewrite.improveAcademic.v1` prompt to the registry so the
      existing rewrite action can produce academic-tone revisions.
- [x] Generate writing from selected sources — section prompt
      includes the workspace source list (title + author + year +
      1-sentence summary) so the AI cites available material.
- [x] Source-to-claim relationship tracking — `claimEvidence` table
      links a projectId + sectionId? + sourceId to a claim string
      with a `role` (supporting / conflicting / gap / context).
- [x] Evidence extraction from sources —
      `ai.projectActions.extractEvidence` runs
      `project.evidence.v1` prompt against source content, parses
      JSON evidence, persists each row with `aiConfidence`.
- [x] Evidence-to-claim mapping — same `claimEvidence` rows with
      `claim`, optional `quote` + `page` fields.
- [-] Source comparison — deferred; today evidence rows are
      surfaced per-source in the UI but there's no side-by-side
      comparison view. Follow-up polish.
- [x] Supporting evidence detection — `role: "supporting"` emitted
      by the extractor and rendered with a primary badge.
- [x] Conflicting evidence detection — `role: "conflicting"` with
      destructive badge.
- [x] Contradiction detection — same conflicting role catches
      contradictions.
- [x] Research gap detection — `role: "gap"` for identified gaps.
- [-] Unsupported claim detection — deferred; would need a
      dedicated audit pass against the drafted doc rather than the
      per-source extractor we shipped.
- [-] Weak evidence detection — deferred; `aiConfidence` is
      captured per evidence row but there's no aggregate "weak
      evidence" surface yet.
- [-] Citation insertion from verified sources — shipped in
      Phase 5 (`/dashboard/citations` copy-to-clipboard).
- [-] Citation style enforcement — shipped in Phase 5 (APA / MLA /
      IEEE / Chicago formatters).
- [-] Reference list generation — shipped in Phase 5
      (`citations.renderAll`).
- [-] Citation and reference synchronization — shipped in Phase 5
      audit surface.
- [x] Academic document review —
      `ai.projectActions.generateReview` scores drafted sections
      across seven dimensions via `project.review.v1` prompt,
      persists to `projectReviews`.
- [x] Grammar quality review — one of the seven review dimensions.
- [x] Academic tone review — dimension.
- [x] Structure review — dimension.
- [x] Logical flow review — dimension.
- [x] Argument strength review — dimension.
- [x] Citation completeness review — dimension.
- [x] Research quality review — dimension.
- [x] Final academic quality report — review card shows overall
      score + summary + per-dimension score/findings/suggestions;
      history collapses older reports below the latest.

## Phase 7: SaaS Operations (COMPLETE)

29 items shipped, 5 deferred (marked `[-]` below with rationale).
Deferrals are either owned by earlier phases (document/file deletion —
Phase 3/5), pending an actual analytics tool integration (product
analytics, system monitoring), or scheduled for a follow-up nightly
job (data retention). Core billing workflow — pick plan on landing →
sign up → SNAP checkout → webhook → subscription active → cancel /
resume / portal — is end-to-end functional.

- [x] Confirm billing provider — **SNAP** (Somali payments network:
      EVC Plus / Sahal / Zaad / Jeeb / Premier / Mastercard). Docs at
      https://snap-website-a1m23p2uz-khaledhussein957s-projects.vercel.app/docs
- [x] Subscription system — `userSubscriptions` table extended with
      SNAP linkage (customer id, subscription id, status, interval,
      current-period-end, cancel-at-period-end, trial ends, latest
      invoice url).
- [x] Free plan — configured in the `plans` table seed with resource
      caps (5 docs, 25 MB storage, 20 research searches/mo).
- [x] Pro plan — $12/mo · $120/yr, 500 std + 200 premium AI actions,
      100 docs, 500 MB storage, 500 research searches/mo.
- [x] Academic plan — $25/mo · $250/yr, 2k std + 800 premium AI,
      500 docs, 2 GB storage, 2k research searches/mo.
- [x] Team plan — $50/mo · $500/yr, 5k std + 2k premium AI, unlimited
      docs, 10 GB storage, unlimited research searches.
- [x] Monthly billing — `startCheckout({interval: "month"})` picks
      `snapPriceIdMonthly` + `priceMonthlyCents`.
- [x] Yearly billing — same action with `interval: "year"`; landing
      page toggle switches between them.
- [x] Subscription upgrades — client calls `billing.startCheckout`
      for the target plan; webhook writes back the new subscription
      row on success.
- [x] Subscription downgrades — same flow. Users who want to drop to
      Free must cancel current sub first (blocked otherwise so we
      don't leave an orphaned SNAP customer).
- [x] Subscription cancellation — `billing.cancel({immediate?})`
      calls SNAP `POST /subscriptions/:id/cancel` with
      `at_period_end` (default) or immediate; optimistic local patch
      plus authoritative webhook.
- [x] Failed payment handling — `invoice.payment_failed` webhook
      persists an `invoices` row with `status: "payment_failed"`;
      surfaced in `/dashboard/subscription` invoice list.
- [x] AI credit system — pre-existing quota (`ai/quota.ts`) untouched;
      Phase 7 layered per-plan resource caps on top.
- [x] Token usage limits — plan.`maxInputChars` (from Phase 1)
      enforced in `checkAndConsume`.
- [x] Feature usage limits — plan.`allowedIntents` gate every AI
      intent per user.
- [x] Document limits — `requireDocumentQuota` in
      `billing/resourceQuota.ts` counts user-owned documents against
      `plans.maxDocuments`.
- [x] Research limits — `requireResearchQuota` counts monthly
      aiRequests rows with `feature: "research-search"` against
      `plans.monthlyResearchQueries`.
- [x] File storage limits — `requireFileStorageQuota` sums user's
      file sizes against `plans.maxFileStorageMb`; storage blob is
      reclaimed on quota-fail so no orphaned bytes.
- [x] Extension usage limits — covered by the pre-existing per-user
      rate-limiter + AI action quota; no separate extension quota.
- [x] Billing webhooks — `/billing/snap/webhook` httpAction; verifies
      HMAC-SHA256 signature with 5-min replay window, rejects
      unsigned / stale payloads, idempotent on `event.id`.
- [x] Subscription status synchronization — every
      `subscription.{created, updated, deleted, trial_will_end}` and
      `invoice.paid`/`invoice.payment_failed` event dispatches to a
      dedicated handler that patches `userSubscriptions` /
      `invoices` in one transaction with the event insert.
- [x] User subscription management — `/dashboard/subscription`:
      current-plan card with cancel/resume/portal, monthly/yearly
      toggle, plan grid, invoice history.
- [x] Admin subscription management — `/admin/subscriptions`:
      revenue rollup (this-month / last-month / MRR / active-sub
      count), paying-subscribers table, recent webhook events with
      processed/error status, per-plan configuration form.
- [x] Plan configuration — `plans` table with per-plan quotas,
      pricing (cents), and SNAP price id bindings; admin can edit
      every field via the /admin form.
- [x] Quota configuration — same admin form covers small/large AI
      quotas, resource caps, and allowed intents.
- [x] Revenue analytics — `admin.revenueSummary` sums paid invoices
      by calendar month + estimates MRR from active subs' plan
      prices.
- [x] AI usage analytics — pre-existing `/admin/ai-usage` dashboard
      (Phase 4) reused; every AI request logs to `aiRequests` with
      cost in micro-USD.
- [-] Product analytics — deferred; would require a third-party
      tool (PostHog / Amplitude) beyond MVP scope.
- [-] System monitoring — deferred; Convex dashboard covers
      infrastructure; app-level uptime dashboards can land later.
- [x] Abuse monitoring — `admin.recentBillingEvents` surfaces
      webhook signature failures + unknown event types; existing
      rate-limiter drops abusive callers automatically.
- [x] User data export — `privacy.exportMyData` query returns JSON
      of profile + subscription + docs + files metadata + academic
      projects + invoices + AI-request summary; UI on
      /dashboard/settings triggers a client-side download.
- [x] Account deletion — `privacy.deleteMyAccount` mutation
      cascades every user-owned row across 14 tables + reclaims
      file storage blobs; requires typed-email confirmation + a
      no-active-paid-subscription precondition.
- [-] Document deletion — shipped in Phase 2 (`documents.remove`).
- [-] File deletion — shipped in Phase 5 (`files.remove`).
- [x] Privacy controls — export + delete surfaced together on the
      settings page.
- [-] Data retention controls — deferred; nightly cron for
      auto-deleting stale drafts is a follow-up. Users can still
      export + delete on demand.

## Phase 7.5: Word-class editor (COMPLETE)

The editor should feel like a complete writing workspace on par with
Grammarly / Google Docs / Word / Overleaf. Shipped in nine
sub-batches (7.5 → 7.13) — the two items that remain (real per-page
pagination + track changes) are large enough to warrant their own
top-level phases and are tracked below as Phase 10 and Phase 11.

**Shipped in the current commit:**

- [x] Menu bar — File / Edit / Insert / Format / View, wired to the
      matching editor commands via shadcn DropdownMenu.
- [x] Export as HTML / Markdown / plain text (client-side Blob
      download; DOCX / PDF still to come).
- [x] Print (`window.print()`).
- [x] Extended font family list — 22 web-safe faces grouped into
      Sans / Serif / Mono in a two-column dropdown.
- [x] Extended font-size list — 8 → 72 px steps.
- [x] Headings 1–6 in the block picker (was 1–3) + Quote + Code
      block as first-class block types.
- [x] Line spacing picker — 1.0 / 1.15 / 1.5 / 2.0 / 2.5 / 3.0 via
      a custom `LineHeight` Tiptap extension.
- [x] Checklist (task list) via `@tiptap/extension-task-list` +
      `@tiptap/extension-task-item`.
- [x] Horizontal rule + Code block toolbar buttons.
- [x] Undo/redo depth capped at 200 in the StarterKit config.
- [x] Locked-AI-action UX — dashed border, Lock icon, "Pro" badge,
      tab-inaccessible when locked, tooltip on the wrapping span so
      Safari/Firefox surface the message.
- [x] All 17 Phase-7 editor-review findings shipped (see review
      comment on `be8cd63`).

**Shipped in the editor-v3 batch (`feat/phase-7.5-editor-v3`):**

- [x] Find & replace modal — inline highlight of matches, N-of-M
      counter, case-sensitive / whole-word toggles, Enter/Shift+Enter
      to step, Ctrl/Cmd+F opens.
- [x] Statistics panel — words / chars (with + without spaces) /
      sentences / paragraphs / reading time / speaking time /
      grammar issues, live-updated via `useEditorState`.
- [x] Image insertion via file upload — new `editorImages` module
      wraps `ctx.storage` and gets served back through the Tiptap
      Image extension. Alt text seeded from filename.
- [x] Small caps + letter-spacing marks (piggyback on TextStyle).
- [x] Alphabetical / Roman-numeral ordered list variants (via
      OrderedList `type` attribute + `listStyle` extension).
- [x] AI writing extras — Humanize / Simplify / Formalize as
      distinct rewrite intents with new versioned prompts.
- [x] Tone dropdown in Review ribbon — 8 presets (Professional /
      Friendly / Confident / Persuasive / Concise / Empathetic /
      Formal / Casual) firing the `tone` intent with the preset as
      the hint.

**Shipped in the exports-ai batch (`feat/phase-7.6-editor-exports-ai`):**

- [x] DOCX export — `convex/exportDocx.ts` Node action walks the
      Tiptap ProseMirror JSON and emits docx primitives (paragraphs,
      headings 1–6, lists, tables, code, blockquote, hard break,
      image placeholder, mark styles).
- [x] PDF export — client-side html2pdf.js dynamic import so the
      600 kB bundle stays out of the initial editor JS. Renders A4
      portrait, 2× scale for retina.
- [x] 6 new AI intents — Professional-Rewrite, Creative-Rewrite
      (selection-based), and Write Introduction / Write Conclusion
      / Generate Title / Generate Abstract (whole-document
      generation, insert at cursor). Prompts, quota validators,
      plan seed + `migratePhase76Intents` helper.
- [x] Paragraph spacing extension — space-before / space-after /
      hanging-indent as global attributes on `paragraph` + `heading`,
      wired to the Layout ribbon.
- [x] Image resize — `width` attribute on the Image node with a
      25 / 50 / 75 / 100 % preset picker in the Insert ribbon.

**Shipped in the content-nav batch (`feat/phase-7.7-content-nav`):**

- [x] DOCX import — `convex/importDocx.ts` Node action reads a
      Convex-stored .docx via mammoth, translates the resulting HTML
      to a Tiptap ProseMirror JSON tree (paragraphs, headings, lists,
      tables, marks, images), and returns it for the client to splice
      via `setContent`. File-menu entry: "Import DOCX…".
- [x] LaTeX / KaTeX equations — `MathInline` + `MathBlock` nodes
      with NodeViews that render via `katex.renderToString`. Insert
      ribbon prompts for the source; broken syntax renders with a
      red-colored fallback rather than throwing.
- [x] Footnotes — `Footnote` inline atom + `FootnoteList` /
      `FootnoteItem` block nodes; auto-numbering derived at render
      time so mid-document insertion doesn't corrupt indices.
      Click-to-scroll from marker to list. References ribbon entry.
- [x] Image drag-handle resize + caption — right-edge drag handle
      snaps to 5% increments; `caption` attribute renders via a
      `<figcaption>` inside a wrapping `<figure>`. Ribbon Insert
      picker also offers preset widths + "Edit caption…".
- [x] Outline right-sidebar tab — auto-generated TOC of headings,
      indent-scaled by level, click-to-scroll behaviour that focuses
      the ProseMirror doc at the heading position.

**Shipped in the citations-insights batch (`feat/phase-7.8-citations-insights`):**

- [x] Citation library UI — References ribbon dropdown lists every
      `researchSource` in the workspace with formatted APA
      previews; picking one inserts the in-text marker. "Insert
      bibliography" tile appends a formatted works-cited list
      (IEEE numbers by first-appearance order for correctness).
- [x] Bookmarks + cross-references — `Bookmark` inline atom plus
      `CrossReference` atom with an ID-based resolver; click-to-jump
      scoped to the owning `.ProseMirror` so version-preview
      duplicates don't hijack the target.
- [x] Document Insights right-sidebar tab — Flesch reading ease,
      Flesch-Kincaid grade level, average sentence length, long-
      sentence count, passive-voice heuristic, per-doc word-count
      goal with progress bar (persisted in the UI store).
- [x] Inline math editing — clicking a math node fires a
      `somverba:edit-math` event; a shared `InlineEditorPopover`
      catches it and shows a proper textarea (Ctrl+Enter to save,
      Escape to cancel). Replaces the prompt-only path.
- [x] Inline footnote editing — click marker → same popover
      pre-filled with the current body; Shift+click still jumps to
      the matching item.

**Shipped in the layout-citations-comments batch (`feat/phase-7.9-layout-citations-comments`):**

- [x] Page setup — paper size (Letter / A4 / Legal / A5),
      orientation, and margin presets (narrow / normal / wide) as
      doc-level global attributes on `doc`. A ProseMirror plugin
      mirrors them onto the editor root as `data-page-*` so CSS
      drives on-screen width and padding; print / PDF export uses
      `@page` rules keyed off the same attributes.
- [x] Header / footer — doc-level text attributes rendered above /
      below the body in the PDF export path (jsPDF paper format
      + orientation forwarded).
- [x] Citation style picker — References-ribbon dropdown flipping
      between APA / MLA / IEEE / Chicago; per-document choice
      persisted in the UI store and drives both the insert menu and
      the appended bibliography.
- [x] RIS + BibTeX import — `convex/citationImport.ts` mutation
      auto-detects the format, parses entries (including multi-
      author BibTeX + RIS pagination fields), and creates
      `researchSources` rows tagged `origin: "manual"`.
- [x] Comments — inline `comment` mark linking a text range to a
      `commentThreads` row; new right-sidebar Comments tab with
      resolve / reopen / delete / reply per thread; click "Show" to
      scroll the doc to the first anchor.

**Shipped in the breaks-watermark-refs batch (`feat/phase-7.10-breaks-watermark-refs`):**

- [x] Page break + section break block nodes — manual insert nodes
      with visible dashed dividers in the editor and inline
      `page-break-before: always` so print + PDF export paginate at
      the marker. Layout ribbon "Page break" + "Section break"
      tiles.
- [x] Watermark — doc-level text attribute on `doc`; rendered as a
      rotated CSS pseudo-element behind body content in the editor
      and as a per-page jsPDF text overlay (with graphics-state
      opacity) in the PDF export.
- [x] References right-sidebar tab — full workspace citation
      library with a search filter and one-click insert, mirroring
      the ribbon dropdown but staying open while writing.
- [x] Footnote list reflow — `appendTransaction` plugin reorders
      the trailing `FootnoteList` items whenever the body-order of
      footnote refs changes, keeping orphan items intact at the end
      and marking the reorder as `addToHistory: false` so undo
      doesn't rewind past user edits.

**Shipped in the sidebar-mentions-columns batch (`feat/phase-7.11-sidebar-mentions-columns`):**

- [x] Column layout — `Columns` block node with 2 / 3 preset that
      emits inline CSS `column-count` in the editor and a marker
      paragraph in DOCX (real `w:cols` splitting deferred to the
      pagination batch).
- [x] Research right-sidebar tab — lists workspace
      `researchSources` with a title/author/journal/DOI search
      filter + click-to-expand abstract preview + link out to
      `/dashboard/research`.
- [x] Review right-sidebar tab — client-side prose-quality checks
      distinct from Insights: duplicate 3-gram detection with
      stop-word skipping, threshold-scaled overused-word list, and
      passive-voice sample sentences pulled from a regex sweep.
- [x] @mentions — `Mention` inline atom + a ProseMirror plugin
      that watches for `@…` at word boundaries and dispatches
      `somverba:mention-query` DOM events; `MentionPicker`
      component filters workspace members via
      `api.workspaces.listMembers` and inserts on click.

**Shipped in the notifications-sections-assignment batch
(`feat/phase-7.12-notifications-sections-assignment`):**

- [x] Notifications table + auto-triggers — new `notifications`
      Convex table with `by_user_and_created` + `by_user_unread`
      indexes. `comments.createThread` / `addReply` /
      `assignThread` fan out via a shared `notifyForComment`
      helper; the editor calls `notifications.notifyMentions` on
      new mention userIds (debounced 1.5s client-side + server-side
      dedup per `(target, document, actor)`).
- [x] Notifications header dropdown — bell icon + unread badge
      (caps at 99+) with a "Mark all read" action, chronological
      list of the last 40 rows, click-to-open the referenced
      document. Reactive via `useQuery` so cross-workspace activity
      lands live.
- [x] Real DOCX section + column output — `renderDoc` now emits
      multiple `docx` `Section`s. `sectionBreak` splits into a
      fresh default section (with an invisible `sv-section-N`
      bookmark) and `columns` emits a section with a real
      `column: { count, space }` config so Word renders the
      requested multi-column region natively.
- [x] Comment thread assignee — optional `assignedTo` on
      `commentThreads`, `comments.assignThread` mutation that
      fires an assignment notification, sidebar Comments tab has
      a per-thread `<select>` picker of workspace members.

**Shipped in the inbox-comment-mentions batch
(`feat/phase-7.13-inbox-comment-mentions`):**

- [x] Dedicated `/dashboard/inbox` route with a paginated
      cursor-based query, kind + read-state filters, per-row
      Mark-read + a "Mark all read (N)" bulk action. Header
      dropdown gets an "Open inbox →" link.
- [x] Comment body mentions — reply input in each ThreadCard
      swapped for a new `MentionInput` component that autocompletes
      workspace members via `@`; stored as `@[Name](userId)`
      tokens; `renderCommentBody` turns them into pill spans.
      Server-side parser + `notifyBodyMentions` fans an extra
      `mention` notification (intersected against workspace
      membership) to tagged users when a comment lands.

**Escalated to their own top-level phases:**

- Real per-page pagination → **Phase 12** (custom
  `PaginationExtension` with dynamic page-height estimation +
  running headers with automatic `counter(page)` numbers).
- Track changes → **Phase 11** (needs Yjs collab foundation; the
  `comment` mark + `mention` node from Phase 7.5 are the two collab
  primitives already in place).

**Explicitly deferred (non-blocking, tracked for a future 7.5.x
addendum — Phase 7.5 is still COMPLETE):**

- [-] Inline "Add comment" ribbon flow using the `MentionInput`
      component. Currently `window.prompt`; swapping requires an
      inline card in the ribbon (not blocking any downstream
      feature — replies already support @mentions via ThreadCard).
- [-] Rich comment bodies (bold / italic / code / links). Current
      body is plain text plus `@[…](userId)` tokens; rich formatting
      would need a mini Tiptap instance per input surface. Deferred
      until the collab primitives from Phase 11 land.

## Phase 8: Browser Extension and Cross-App Integrations (COMPLETE)

24 items shipped, 5 explicitly deferred (marked `[-]` below with
rationale). Deferrals are mostly Docs-canvas quirks (Google Docs
paints on a `<canvas>` so browser Selection APIs don't work), the
in-popup chat pane (opens the web app instead), and citation
insertion inline (still routed through the citations page).

- [x] Plasmo browser extension shell — pre-existing (Phase 0).
- [x] Extension session bridge — pre-existing token-based auth in
      `lib/session.ts`.
- [x] Extension authentication — pre-existing extension-token flow
      (mint in web app, paste into popup).
- [x] Extension popup — pre-existing Home + Research + Settings
      tabs, upgraded in this batch with in-page assistant controls
      + a real research search field.
- [x] Production AI actions — extension token-authenticated
      streaming rewrite via the existing `/ai/rewrite/stream`
      httpAction. New `lib/rewrite-stream.ts` handles SSE parsing.
- [x] Text selection integration — new `lib/selection.ts` reads
      the browser's Selection + falls back to the focused
      contenteditable ancestor.
- [x] Input integration — universal `<input>` support via
      `setRangeText` + `input`/`change` event dispatch so React
      controlled components pick up the update.
- [x] Textarea integration — same code path as input.
- [x] Contenteditable integration — prefers
      `execCommand("insertText")` for undo-stack fidelity on Gmail
      / Notion, falls back to Range replacement when blocked.
- [x] Gmail integration — dedicated adapter tags the compose
      contenteditable so the universal floater picks it up cleanly.
- [-] Google Docs integration — Docs paints its own text on a
      `<canvas>` (since Feb 2021), so `window.getSelection` inside
      the doc body always returns collapsed. Adapter drops a meta
      marker so the popup can show a "Docs isn't fully supported —
      copy/paste through the popup" hint. Full support requires
      the sync-clipboard API + a canvas-selection watcher, deferred.
- [x] Notion integration — adapter tags the page-content root so
      the universal floater/replace path activates on every block.
- [x] LinkedIn integration — adapter tags the post + message
      composers (both `contenteditable=true` with `role=textbox`).
- [x] General website integration — the universal floater matches
      `<all_urls>` (excluding the SomVerba web app + the extension's
      own popup surfaces).
- [x] Grammar correction — `fix` intent surfaced in the floater
      + popup.
- [x] Rewrite — `rewrite` intent.
- [x] Improve — `improve` intent.
- [x] Tone adjustment — `tone` intent (popup Home tab).
- [x] Shorten — `shorten` intent.
- [x] Expand — `expand` intent.
- [-] AI chat in extension — deferred; the popup Research tab
      launches the web app's `/dashboard/ai-assistant` in a new
      tab instead of embedding a chat surface.
- [x] Research selected text — Research tab's search field
      opens `/dashboard/research?q=<selection>` in a new tab.
- [-] Inline citation suggestions — deferred to the editor
      citations-insertion batch; the popup deep-links to
      `/dashboard/citations` instead.
- [x] Replace selected text — `lib/replace.ts` handles all three
      surfaces with input events dispatched downstream.
- [x] Preserve text formatting — contenteditable replacement uses
      `execCommand("insertText")` first, which keeps the target's
      undo history + native formatting intact.
- [x] Site-specific settings — new `lib/site-prefs.ts` +
      `chrome.storage.local` persistence + a Settings-tab card
      that lets the user disable the floater on the active
      hostname or globally switch it to "shortcut only".
- [x] Permission management — Plasmo auto-derives host permissions
      from each content script's `matches`. Adapters keep host
      permissions minimal (per-site rather than `<all_urls>`).
- [x] Minimal host permissions — the universal floater is the
      only script that hits `<all_urls>`; adapters (Gmail, Notion,
      LinkedIn) narrow to their specific hosts.
- [x] Secure API communication — every request carries the
      extension token via `Authorization: Bearer <token>` (rewrite
      action) or an `extensionToken` field (streaming httpAction);
      no long-lived credentials in the DOM.
- [x] User-controlled activation — two modes: "on selection"
      (default) shows the floater whenever text is selected, or
      "shortcut only" hides it unless the user hits Alt+Shift+S.
      Escape always dismisses.
- [-] Additional shipped surfaces documented for future batches:
      inline chat pane, DOCX/PDF file-drop from the popup,
      workspace switcher in the extension.
- [-] Extension-side unit tests — deferred; the extension package
      doesn't yet have a jsdom-based test runner. Follow-up: add
      vitest + jsdom to `som-verba-ai/package.json` and cover
      `lib/selection.ts`, `lib/replace.ts`, `lib/site-prefs.ts` +
      `baseHost`, and `lib/rewrite-stream.ts` SSE parsing.

## Phase 9: Collaboration and Organizations

Shared documents / comments / mentions / activity history / document
permissions / organization workspaces / team members / team roles /
shared AI usage all landed across Phases 6.x → 7.x (workspaces +
membership tables, comment threads with `@mention` support, notifications
inbox, per-workspace AI usage aggregation, viewer/editor/admin roles).
This phase covers the two collaboration features that weren't yet
shipped and the remaining institutional-tier scope.

### Phase 9.1 — Team invitations + team analytics (COMPLETE)

- [x] `workspaceInvitations` table + CRUD (`convex/workspaceInvitations.ts`)
      — admin `invite` (upserts on workspace+email, 30-day TTL),
      `revoke`, invitee `listMine` / `accept` / `decline`, plus
      `listForWorkspace` for the settings picker.
- [x] Team analytics query (`convex/teamAnalytics.ts`) — per-workspace,
      per-member monthly rollup covering docsAuthored, aiRequests
      (small + large tiers), commentsPosted, mentionsReceived, with
      row + workspace-total shapes. Viewer+ access; bounded reads.
- [x] Invitation UI — admin invite form now falls back from
      direct-add to pending invite when the target email has no
      account yet; workspace settings page lists pending invites with
      revoke; `/dashboard/invitations` for invitees to accept/decline;
      header `MailPlus` badge shows pending count.
- [x] `/dashboard/team` — sortable per-member table with workspace
      totals row, tied to the sidebar's active workspace.

### Phase 9.2 — Centralized (per-workspace) billing (COMPLETE)

- [x] `workspaceSubscriptions` schema — mirrors `userSubscriptions`
      keyed on workspaceId + a `seatCount` column.
- [x] `plans` extended with `includedSeats`, `perSeatMonthlyCents`,
      `perSeatYearlyCents`, and `isTeamPlan` so admins can flag which
      plans show up in the workspace plan picker.
- [x] `convex/workspaceBilling.ts` — `forWorkspace` summary,
      `invoicesFor` (admin-only), `teamPlans`, `switchToFree`,
      `startCheckout` (with per-seat pricing math), `cancel`,
      `resume`, `openPortal`. Every mutation/action asserts admin.
- [x] SNAP webhook routes `metadata.workspaceId` events into the
      workspace table; `handleInvoice` back-fills `workspaceId` on
      the shared `invoices` rows.
- [x] Seat enforcement — new `assertSeatAvailable` helper called from
      `inviteByEmail` and `workspaceInvitations.accept`. Role patches
      don't count against the cap; personal workspaces skip the check.
- [x] `/dashboard/workspace/billing` page — plan cards, seat picker,
      cancel/resume/portal, invoice history.
- [x] Seat-limit banner in the settings Members panel, links back to
      the billing page when the workspace is full.

### Phase 9.3.1 — Institutional organizations: foundation (COMPLETE)

- [x] `organizations` schema — top-level container above workspaces
      with `slug` / `emailDomain` / `systemPrompt` and creator
      audit.
- [x] `organizationMembers` schema with `student | faculty |
      supervisor | orgAdmin` role hierarchy.
- [x] `workspaces.organizationId` optional back-link + `by_organization`
      index so a workspace can join an org.
- [x] `convex/organizations.ts` — listMine, listMembers,
      listWorkspaces, createOrganization (creator becomes first
      orgAdmin), inviteMember (existing-account only for now),
      setMemberRole (last-admin guard), removeMember (same guard),
      updateOrganization (name / prompt / email domain),
      attachWorkspace / detachWorkspace (both require org-admin AND
      workspace-admin).
- [x] `/dashboard/organization` UI — org switcher chips, stat
      cards, org AI prompt editor, invite form, member roster with
      role-change + remove, workspaces list for faculty+.
- [x] 11 new convex-test cases: create/last-admin/slug/invite
      flows + workspace attach/detach permissions.

### Phase 9.3.2 — Assignment workspaces (COMPLETE)

- [x] `assignments` + `studentAssignments` schema tables with
      by_organization / by_assignment / by_student / by_workspace
      indexes for the roster + child-workspace joins.
- [x] `convex/assignments.ts` — createAssignment, listForOrganization,
      listMine (student view), listStudentsForAssignment, addStudent
      (auto-provisions child workspace + clones template document,
      auto-adds student to org if missing, idempotent per pair),
      removeStudent, updateStatus (student flips assigned →
      in-progress → submitted; owner grades), deleteAssignment
      (sweeps linkages, preserves student workspaces).
- [x] `resolveEffectiveWorkspaceRole` in workspaces.ts — composes
      direct `workspaceMembers` with the org-role fallback.
      Mapping: orgAdmin → admin, supervisor → viewer, faculty →
      editor, student → no implicit access. `requireWorkspaceRole`
      now returns `{ userId, role, membership: … | null }`.
- [x] `documents.get` reads via the effective resolver so faculty
      / supervisors / orgAdmins get access to student workspaces
      attached to their org.
- [x] UI: assignments section + expandable roster on
      `/dashboard/organization`, plus a "Your assignments" panel
      for students with submit-button and deep-link into the
      cloned document.
- [x] 10 new tests: create + validation, addStudent flow +
      idempotency + template-copy, effective-role composition for
      faculty / supervisor / student isolation, submit + grade
      status guards.

### Phase 9.3.3 — Institutional analytics (COMPLETE)

- [x] `institutionalAnalytics.forOrganization` query — faculty+
      scope, aggregates docs / AI requests / comments / mentions
      across every workspace attached to the org, and returns a
      per-assignment progress table (students, submitted, graded,
      overdue). Client passes `now` per Convex guidelines.
- [x] UI: "Institutional analytics" section on the org page with
      stat cards + per-assignment progress table.
- [x] 3 new tests: faculty+ gating, aggregate totals, overdue flag.

### Phase 9.3.4 — Pending org invitations (COMPLETE)

- [x] `organizationInvitations` schema mirroring Phase 9.1's
      workspace version — same TTL, upsert-on-(orgId, email),
      by_expiresAt sweep index.
- [x] `convex/organizationInvitations.ts` — invite (upserts, org
      admin only), revoke, listMine (invitee), listForOrganization
      (admin), accept (validates email, checks org still exists,
      bumps memberCount), decline (silent on mismatch),
      sweepExpired internal mutation.
- [x] `convex/crons.ts` wires the nightly sweep (staggered 15
      minutes after the workspace sweep).
- [x] `deleteOrganization` cascade-sweeps pending invitations so
      invitees don't see dead-org invites in listMine.
- [x] `/dashboard/organization` invite form falls back from
      direct-add to pending-invite when `ERR_NO_ACCOUNT`, mirroring
      the workspace settings flow. Pending Invitations panel shows
      the queue with per-row revoke.
- [x] `/dashboard/invitations` page + header MailPlus badge now
      surface BOTH workspace and organization invitations.
- [x] 7 new tests — 212/212 project-wide.

### Still deferred (needs Phase 11 or a follow-on batch)

- [ ] Real-time presence — remote caret + selection highlights.
      Blocked on Phase 11 (Yjs sync layer).
- [ ] Real-time collaboration — see Phase 11.
- [ ] Cross-org anonymized benchmarks (opt-in). Nice-to-have on
      top of institutional analytics.

## Phase 10: Advanced Intelligence

- [] Personal writing style profile
- [] User writing preferences
- [] Custom vocabulary
- [] Preferred sentence length
- [] Preferred tone
- [] Writing history analysis
- [] Personalized writing suggestions
- [] Long-document understanding
- [] Cross-document context
- [] Project memory
- [] Workspace knowledge
- [] Personal knowledge base
- [] Semantic document search
- [] Literature theme clustering
- [] Advanced research gap detection
- [] Advanced source comparison
- [] Advanced contradiction detection
- [] Evidence strength analysis
- [] Argument strength analysis
- [] Claim verification
- [] Research timeline analysis
- [] Writing quality score
- [] Clarity score
- [] Academic quality score
- [] Citation completeness score
- [] Argument strength score
- [] Document consistency score

## Phase 12: Per-page pagination (NOT STARTED)

Escalated out of Phase 7.5 because it needs a dedicated
`PaginationExtension` — Tiptap has no native pagination and every
downstream feature (running headers with `counter(page)`, page-count
Stats, print-accurate PDF export, drag-a-page reordering) depends
on knowing where page breaks fall. Renumbered to 12 to avoid
colliding with the pre-existing Phase 10 (Advanced Intelligence).

- [ ] `PaginationExtension` — measures rendered block heights and
      inserts virtual page-break decorations in the editor.
- [ ] Running headers/footers keyed on page number.
- [ ] "N of M" page counter in the status bar.
- [ ] Print + PDF export honours the same page splits.
- [ ] Header/footer per-section (odd/even, first-page-different).

## Phase 11: Real-time collaboration (NOT STARTED)

Escalated out of Phase 7.5 because track changes / concurrent
editing needs a CRDT foundation. The `comment` mark + `mention`
node are already primitives that a Yjs layer can adopt without
rework.

- [ ] Yjs document sync via Convex (WebSocket bridge or
      convex-sync-yjs component).
- [ ] Presence — remote caret + selection highlights.
- [ ] Track changes — accept/reject per-suggestion overlay.
- [ ] Concurrent comment threading (avoid the current single-writer
      `messages: [...]` array pattern).
- [ ] Offline queue + reconciliation.
