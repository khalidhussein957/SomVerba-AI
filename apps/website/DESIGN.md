# Website design

## Plans, billing and usage

Personal Plans & billing retains `/dashboard/subscription`; personal Usage lives at `/dashboard/usage`. Workspaces use `/dashboard/workspace/billing` and `/dashboard/workspace/usage`, with an explicit `workspaceId` in cross-links and payment returns. An unavailable explicit workspace never falls back to another account. Account-menu links remain personal; workspace-menu links name their scope through the selected workspace. Sidebar allowances follow personal and explicit workspace billing routes.

Plans & billing owns subscription status, comparison, seats, renewal, payment controls and invoices. Usage owns monthly allowances, remaining actions, reset information, prepaid credits and credit activity. Workspace members retain read access without payment or invoice-management controls. Non-Team workspaces explicitly identify the personal allowance fallback and link to personal Usage instead of displaying workspace credits alongside it. AI Chat continues to use personal allowances.

Both surfaces retain the existing colors and typography, with named accounts, readable numeric summaries, stacked mobile controls, semantic progress indicators and keyboard-accessible invoice scrolling. Wallet checkout separates plan/seat purchases from credit purchases. Plan selection transfers its interval and seat count, moves focus to the payment section, and shows a review amount; prorated seat charges remain subject to the phone approval amount. Pending and unknown payment safeguards and retry identities are retained. Loading, error/retry, empty and unavailable states are distinct. Labels, status names, dates and currency formatting follow the interface locale.

Validation on 2026-11-04: 21 targeted browser scenarios passed across runs (seven each in Chromium, Firefox and WebKit), using disposable local PostgreSQL and mocked billing responses on an isolated Next development server. Screenshots checked mobile and desktop layouts. An initial cold-compilation timeout required a local-only longer readiness allowance; a Firefox native context-disposal failure was resolved in this suite by draining routes and explicitly closing the page. Development-server logs still included aborted-request warnings. The final billing/usage React regressions passed, as did backend scope/authorization, existing payment/webhook and signup/pricing handoff tests. All 26 real-PostgreSQL AI billing integration tests passed. TypeScript and scoped component lint passed. Independent review corrected legacy credit-checkout eligibility and sidebar account scope. This was targeted validation, not a full repository suite or physical-device/live-payment acceptance run.

## Purpose
The landing page helps a first-time visitor understand SomVerba and start a writing request. The user requested an uncluttered page that anyone can understand, while retaining the AI textarea and paid plans.

## Direction
A quiet writing desk: warm off-white paper, white input surfaces, dark ink, and restrained green. Lora headlines introduce the academic context; DM Sans handles controls and body text. Both fonts are self-hosted with their licenses. Typography and simple rules establish hierarchy without decorative imagery or animated entrances.

The grounded directions considered were a thesis title page, a research notebook, a university writing centre, an academic journal, a quiet writing desk, a library catalogue, and a supervisor's annotated draft. The writing desk carries the form and reading order with the fewest unfamiliar conventions. A dense editorial or decorative interface would conflict with the user's explicit request for simplicity.

## First viewport
A short statement of purpose, one explanation, and a working composer. Write, Research, and Improve change the input's example and placeholder without discarding typed text. Continue saves the prompt in tab-scoped storage and opens sign-in. The payment requirement is visible before submission; no generation starts automatically.

## Page structure
- Compact navigation with How it works, Pricing, and Sign in.
- Composer with one main action and one optional example.
- Four animated product demonstrations covering paper search, grammar and citations, uploaded reports as AI context, and review comments.
- Paid pricing with optional expanded usage limits.
- Four native disclosure questions and a static footer.

Prices come from the public API. Seed defaults are labeled when live pricing fails; unavailable checkout leads to contact. Annual billing shows the full annual payment.

## Research
Reviewed [Paperpal](https://paperpal.com/), [Jenni](https://jenni.ai/), and [Grammarly](https://www.grammarly.com/) for product positioning and first actions. Used [NN/g's progressive disclosure guidance](https://www.nngroup.com/articles/progressive-disclosure/) and [web reading guidance](https://www.nngroup.com/articles/how-users-read-on-the-web/) to reduce initial choices and simplify headings. Competitor claims, user counts, and testimonials are not reused.


## Product demonstrations
Reviewed the live Jenni and Paperpal pages and the supplied screenshots. Each split row explains one action beside a simplified product example. Demo stages advance once, at 1.9-second intervals, only while visible and the tab is active. Pause, replay, and next controls support manual exploration. Reduced motion disables automatic advancement and CSS animation.

Demos are explicitly illustrative and make no live search or AI calls. Paper links are real arXiv sources. Citation output uses the shared product formatter. Upload examples use authored report text. Claims match the research, editor, file extraction, and comments implementation. No competitor user counts, exact PDF location tracing, unsupported integrations, or plagiarism claims are included.


## Full landing-page explanation
Expanded the story around the demonstrations with a labelled workspace overview, three ordered onboarding steps, detailed explanations of the four tool areas, use cases for students/researchers/supervisors, eight FAQ answers, and a closing composer link. Jenni informed the depth and page hierarchy. SomVerba copy remains grounded in its existing tools. No borrowed testimonials, institution logos, adoption metrics, or unsupported feature claims. Static server-rendered sections reuse existing fonts and colors and require no new dependencies.



## Language support
English is the first-visit default. A native English/Soomaali selector appears in public, authentication, dashboard and admin navigation. Locale prefixes are visible as /en and /so, with the current URL taking priority over the remembered preference. The page structure and typography are shared across languages. Somali labels can wrap in body content; mobile branding and navigation retain a single clear row. Switching preserves the path, query and hash and saves the landing draft first. UI copy is translated before SSR and hydration using next-intl, without changing documents or source titles. See I18N.md for the routing and catalog conventions.


## Writer navigation
The writer sidebar has six main destinations: Home, Documents, Projects, Library, Find papers and AI Chat. New offers real document/chat creation and links to project creation or source upload. Recent documents are collapsible and search metadata on the server before pagination. Library holds uploads, RIS/BibTeX import and saved sources, with a link to Citations; Find papers holds discovery. Legacy Writing and Research URLs redirect to Home and Library. Team activity and organizations live in the workspace menu, with admin-only team analytics kept behind its role gate. Help documents existing controls and keyboard shortcuts; the header reuses the notifications inbox. The four-step setup checklist reads real saved records and is hidden for viewers. Allowances identify the effective billing account. Admin navigation remains a separate view.

A production check exposed proxy re-entry on locale rewrites. UI routes now live natively under app/[locale] while API routes stay at app/api. The proxy redirects only unprefixed pages and passes localized paths through with authoritative headers.

## Public header

The landing page, About, Contact, Extension and policy pages share one solid,
sticky header. Jenni and Paperpal informed the separation between brand,
navigation and account actions. SomVerba keeps its existing pen mark, ink and
green palette, with Features, How it works, Pricing, About and Contact in the centre.
English/Soomaali, Sign in and a green Get started action sit on the right.
Get started opens account creation without promising free access; both account
links preserve a typed composer draft before navigating. Below 1100 pixels,
the primary action stays visible beside a menu button. The accessible drawer
includes every main link, Extension, language selection and account
actions, with focus containment and Escape dismissal. Section links account
for the sticky header height.


## Writer home and AI Chat

Home leads with document creation, AI Chat, paper discovery and source upload, followed by recent drafts. Viewers receive a library link and cannot create documents. Plan management is a quiet footer link; the sidebar retains real allowances. AI Chat uses a single conversation column and an accessible history drawer. New conversations are created on the first send. Starter prompts only fill the composer. Drafts stay separate for each conversation, and rejected requests restore unsent text. Answers render Markdown with HTML and remote images disabled; HTTP(S) links come from the answer itself. Copy controls copy the original answer. The composer stays visible at narrow widths, and Enter respects IME composition. Both pages share the public header’s green and local DM Sans fonts, with English/Soomaali copy.

Chat selections use URL history so refresh and Back/Forward retain the selected thread. Unsent drafts are saved per account and conversation in session storage, with a visible notice when browser storage is blocked. The history drawer restores focus to its trigger and prevents deletion of an actively streaming thread. Completed or interrupted streamed text stays visible until the matching saved answer arrives. Older-message pagination preserves the reading position. Viewer empty states explain shared documents rather than offering creation.

## Authentication

Authentication uses one centered form with a full-width Continue with Google button. Sign-in and sign-up have no promotional panel or marketing description. The small brand link, English/Soomaali switcher, account-switching links, recovery instructions and policy links remain available. GitHub is not offered on the auth forms; the underlying provider configuration is unchanged.

## Signup personalization

After email verification or a first Google signup, new accounts answer four optional questions on a dedicated screen: role, current work, help needed and writing language. Each step uses native radios or checkboxes with Back, Continue and Skip for now. Saving or skipping records a status in the existing private writing profile, then resumes the original product URL, including paid-plan selection. Existing accounts are not automatically enrolled. Settings links back to the questionnaire for editing. Interface language stays independent from the preferred writing language. Dashboard headings and shortcuts, AI Chat starter prompts and AI writing guidance use the saved answers. No migration or checkout is triggered by completing the questions.

The signup review added a shared guard for Google/email attempts and verification/resend operations. Verification and password-reset completion resume their destination immediately. Password guidance matches the ten-character signup rule, and validation announcements no longer change a field's accessible name. Questionnaire drafts are validated and retained in tab storage per account and editing mode, then cleared after saving, skipping or cancelling. Expired sessions return to sign-in with the onboarding destination intact; transient session failures offer Retry. Onboarding destinations are normalized before the authenticated-route allowlist is checked.
