# SomVerba AI Implementation Plan

## Goal

Build a focused web MVP for AI-assisted writing before expanding into research, browser extensions, collaboration, and billing.

## Phase 1: MVP Scope

- Authentication and user workspace
- Documents with autosave and version history
- Tiptap writing editor
- Grammar correction with highlighted issues
- Rewrite, simplify, expand, and tone actions
- Context-aware AI assistant
- Usage, latency, quality, and cost targets

## Phase 2: Editor Vertical Slice

- Install and configure Tiptap
- Add headings, lists, links, tables, and text decorations
- Add selected-text AI actions
- Add suggestion popups with accept/reject behavior
- Use Zustand for local UI state
- Use Convex for document and server state

## Phase 3: Convex Foundation

- Add authentication and identity mapping
- Create users, workspaces, documents, versions, AI requests, and usage tables
- Add ownership and role-based access control
- Add bounded queries, indexes, and server-side authorization
- Follow `convex/_generated/ai/guidelines.md`

## Phase 4: AI Layer

- Define a provider-neutral interface
- Implement generation, rewriting, analysis, and streaming
- Add prompt versioning and model configuration
- Track input tokens, output tokens, feature, model, and estimated cost
- Add quotas, rate limits, retries, and failure states
- Build grammar and rewrite engines first

## Phase 5: Files and Research

- Add signed object-storage uploads for PDF and DOCX files
- Create asynchronous processing jobs
- Extract text, chunk content, and generate embeddings
- Add research search through server-side actions
- Store verified sources before generating citations
- Support APA, MLA, IEEE, and Chicago formats

## Phase 6: SaaS Operations

- Confirm the billing provider and webhook contract
- Add plans, subscriptions, AI credits, and feature limits
- Add admin user, subscription, usage, and system controls
- Add product and AI usage analytics
- Add privacy, export, deletion, and abuse-monitoring workflows

## Phase 7: Expansion

- Build the Plasmo browser extension as a separate client
- Start with text selection and contenteditable fields
- Add Gmail, Google Docs, Notion, and LinkedIn integrations incrementally
- Add comments, collaboration, and presence after the single-user workflow is stable

## Validation Checklist

- Type checking and linting pass
- Production web build succeeds
- Convex function and authorization tests pass
- AI actions handle loading, streaming, errors, and retries
- Suggestions never overwrite text without user confirmation
- Usage limits cannot be bypassed client-side
- Uploaded files are access-controlled
- Citations originate from verified source records
