# SomVerba AI

## Platform and stack

Web application built with Next.js, React, PostgreSQL, Better Auth, and TanStack React Query. The API and web application have Cloudflare adapters.

## Audience and purpose

Students and researchers develop academic proposals, research papers, theses, and defence books. Teams and supervisors collaborate through documents, comments, and shared workspaces.

## Main workflow

Visitors describe their idea in the landing-page composer. Submission saves the draft in tab-scoped browser storage and opens sign-in. Paid users can restore the draft in a new assistant conversation and choose when to send it. Unpaid users see plan selection first.

Research workflows connect questions, objectives, methodology, chapter review, saved sources, and uploaded reports. AI assistance does not replace the user's review of evidence or citations.

## Business direction

The user requested paid-only plans. Marketing and subscription selection show Pro, Academic, and Team. Existing server-side Free entitlements remain a separate migration requirement; hiding the plan in the UI does not enforce paid-only access across the API.

Monthly AI action allowances are consumed before prepaid credits. Credit charges depend on the action and tier, rather than a fixed token conversion. Public pricing comes from the API; offline seed prices must be labeled as defaults.

New accounts receive a four-question, skippable personalization flow after verification. Role, work type, help needs and writing language are saved in the existing writing profile and can be edited through Settings. These preferences tailor home shortcuts, chat starter prompts and AI guidance. Completion resumes the chosen plan or original destination; it does not purchase a plan or change permissions.
