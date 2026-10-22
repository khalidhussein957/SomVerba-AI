# Browser tests

The full browser suite runs in desktop Chromium, Firefox, and WebKit. The complete proposal persistence suite also runs with Pixel 7 (Chromium) and iPhone 13 (WebKit) profiles, including refresh, navigation, multiple tabs, offline reconnection, recovery copies, quota warnings, and signup hydration. These are Playwright mobile emulations with mobile viewport, user agent, pixel density, and touch support; they do not replace physical Android/iOS testing. Tests use the real frontend and a throwaway **local anonymous Convex backend**. Do not enable `E2E_TEST` or `AI_FAKE` on a shared or cloud deployment.

Use a disposable checkout with dependencies installed (root and `website`). Start `node e2e/start-backend.mjs` in another terminal, run `node e2e/setup-backend.mjs`, then install the three browser engines with `bun x playwright install chromium firefox webkit`.

The launcher rejects cloud credentials and conflicting selectors in the shell, `.env`, and `.env.local` before starting Convex. It pins startup to an anonymous target and ports 3210/3211 using a dedicated environment file. Use this launcher instead of invoking `convex dev` directly for browser tests.

Setup requires Node 20.12+ (`node:util.parseEnv`). It rejects conflicting deployment credentials/selectors in the shell or `.env.local`, and pins every CLI write to a temporary file containing only the validated anonymous deployment. The temporary file is removed on success or failure; `.env` cannot select the target.

Run from the repository root:

```sh
bun run e2e                         # all browser flows
bun run e2e proposal-drafts.spec.ts # proposal save/resume on all five profiles
bun run e2e --project=mobile-chromium --project=mobile-webkit # mobile only
bun run test                        # unit/component/backend tests
```

Playwright builds the frontend against localhost and starts port 3100. An existing server on that port is deliberately rejected. CI provisions the local backend and runs every browser spec automatically.

`proposal-drafts.spec.ts` covers:

- Sign-up controls remain disabled until hydration and retain the first entered field afterward.
- Selecting another browser recovery copy (including canceling the confirmation) preserves the current copy and restores every plan field when opening either copy.
- Native localStorage quota exhaustion preserves readable recovery, warns about uncached edits, and saves those edits while storage remains full.
- Generated suggestions survive refresh; applying and editing objectives, questions, methodology, study approach, and all seven chapter titles survives a fresh context without recovery storage. Stale suggestions remain disabled after resume.
- Five- and seven-chapter drafts restored after refresh before autosave, then from the server in a fresh authenticated context without recovery storage. Active recovery cleanup is asserted.
- Leaving and reopening the guide and navigating away from the project.
- Two tabs adopting saved changes and requiring renewed plan review.
- Simultaneous edits retaining the conflicting tab's recovery copy across refresh.
- Navigation with an offline save already pending, newer edits in the reopened guide, recovery-pointer preservation, and explicit conflict resolution after reconnecting.
- Offline edits held beyond the autosave delay, reconnecting and persisting through refresh.

The tests use fresh accounts/projects and assert persisted data through authenticated public Convex queries. No hooks, storage APIs, or Convex responses are mocked. The quota test fills native localStorage with a test-only padding key and removes it in a finally block. Playwright's clock pauses the real autosave timer to make pre-save navigation and simultaneous edits deterministic. Offline scenarios combine browser network emulation with explicit WebSocket disconnection and reconnection blocking, because Firefox and WebKit can keep existing sockets alive. Online WebSocket traffic is forwarded to the real backend without modifying messages. Failure traces are retained in `e2e/test-results` and uploaded by CI.
