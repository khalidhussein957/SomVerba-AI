# Implementation status and follow-up work

The current application uses PostgreSQL, Better Auth and TanStack React Query. Current service locations and feature coverage are documented in NEON-MIGRATION.md; release prerequisites are in PRODUCTION.md. This document tracks product work beyond the completed backend migration rather than instructions for the retired backend.

Implemented areas include authentication, dashboard/navigation, rich document editing, collaborative editing/cursors, history/restore, offline recovery, comments/mentions, research/citations, guided proposals and defence books, AI conversations/rewriting, credit/subscription administration, teams/institutions/assignments, notifications, browser extension access and scheduled maintenance.

Existing ProseMirror step/version collaboration, concurrent comments and offline reconciliation are implemented. A separate Yjs migration is not required for the current workflow. Further product work may include track-changes overlays and optional cross-institution anonymized benchmarks. The ideas below are a roadmap, not claims that these additional capabilities are implemented or required to deploy.

## Phase 10: Advanced Intelligence

- [x] Personal writing style profile
- [x] User writing preferences
- [] Custom vocabulary
- [] Preferred sentence length
- [x] Preferred tone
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
