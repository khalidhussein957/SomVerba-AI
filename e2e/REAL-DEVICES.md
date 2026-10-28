# Physical-device testing setup

Status: preparation only. The user has another testing service; its name and physical-device entitlements are still pending. The BrowserStack instructions below are a researched option, not the selected integration. No provider account, tunnel, paid session, or physical-device test has been started. Existing mobile Playwright projects are emulations.

## Recommended service

Use BrowserStack **Automate** for automated website testing on physical Android Chrome and iPhone Safari. BrowserStack Live is the optional manual-testing product; App Automate is for native/hybrid apps and is not required for this website.

1. Create or sign into https://www.browserstack.com/users/sign_up.
2. Confirm that the account/trial includes Automate real Android and iOS devices and Local Testing. Verify entitlements before purchasing a plan. Start with one parallel session.
3. Obtain the Automate username and access key from account settings. Store them locally as BROWSERSTACK_USERNAME and BROWSERSTACK_ACCESS_KEY environment variables, or as CI secrets. Do not paste credentials into chat or commit them. No real-device credentials belong in NEXT_PUBLIC_* variables.
4. Choose one available Android Chrome phone and one iPhone Safari device/OS pair from the account's current device inventory. Record exact model, OS and browser versions with each result.

## Connection and compatibility work before the first run

Use the disposable local PostgreSQL test database and synthetic Better Auth accounts described in README.md. Never enable test configuration on a shared production environment.

BrowserStack Local can reach private services and supports WebSockets. The setup must route the website and its same-origin API on port 3200; the PostgreSQL database remains private and is never exposed to the phone or tunnel. Starting a tunnel exposes reachable test-service content to the provider; keep it scoped to the disposable environment and stop it after the run.

The current tests and frontend build use localhost/127.0.0.1. Those addresses cannot simply be assumed to work on a remote phone. BrowserStack documents bs-local.com mapping for iOS. Establish and verify device-reachable HTTPS/WSS URLs and auth origins before building the remote-test frontend. The proposal code uses crypto.randomUUID(), so verify window.isSecureContext and crypto.randomUUID in the actual phone browser. Also verify login and a successful authenticated PostgreSQL query and collaboration update before persistence tests. Do not change existing local-only endpoint guards to allow arbitrary cloud targets.

The current proposal suite is NOT ready to run unchanged on BrowserStack iOS. Its supported-command reference explicitly excludes clock.pauseAt and clock.resume, which our tests depend on. The real-device adapter must replace this timing strategy with a supported way to hold/release saves, verify the server remains unchanged while held, and retain all recovery assertions. Verify multi-tab contexts, dialogs, storage access and reconnection controls on actual devices as part of the initial compatibility run. Unsupported operations must be reported as blocked, never silently skipped or replaced by emulation.

Keep real-device execution opt-in and separate from the default local Playwright configuration. Do not add an automatic paid CI job before account access and a successful compatibility run.

## Required acceptance checks on each physical phone

- Create fresh student accounts and five- and seven-chapter projects.
- Save context, methodology, study approach, multiple objective/question pairs, and chapter titles. Refresh, navigate away/back, and resume in an independently authenticated session. Assert exact values and pair counts against independent fixtures and the real backend.
- Hold server saving, create distinct complete drafts in two tabs, cancel a recovery selection, then open each recovery copy. Verify every field, both pair counts, preservation of the other copy, refresh, and subsequent server save.
- Fill native localStorage using a test-only padding key until a real QuotaExceededError occurs. Verify readable recovery survives, newer edits remain visible, and the warning appears. Keep storage full until the backend acknowledges the newest edits. Confirm storage still rejects writes and refresh restores the saved draft. Remove only the padding key in finally.
- Capture session URL, device/OS/browser versions, test outcome, and failure artifacts. Mark a case passed only after its assertions execute on the physical device.

## Official references (checked 2026-10-22)

- Android: https://www.browserstack.com/docs/automate/playwright/playwright-android
- iOS: https://www.browserstack.com/docs/automate/playwright/playwright-ios/nodejs
- iOS supported operations: https://www.browserstack.com/docs/automate/playwright/references/supported-ios-commands
- Local connectivity: https://www.browserstack.com/docs/local-testing/network-and-architecture
- iOS local URL mapping: https://www.browserstack.com/docs/live/local-testing/set-up-local-testing

Next required input: service/account choice and credentials configured securely on the test host. Then select entitled devices, establish the private connection, implement and validate the real-device adapter, and run the acceptance checks above.
