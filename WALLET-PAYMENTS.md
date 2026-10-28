# Wallet payments

WaafiPay and Premier Wallet use explicit prepaid purchases, not recurring subscriptions. Existing SNAP customers keep their subscription, cancellation and billing-portal paths. A wallet purchase cannot overwrite a SNAP subscription. Prepaid access expires according to `current_period_end`; manual renewal extends the same plan and term. Plan/term changes and seat reductions wait until expiry. Additional seats can be purchased during the prepaid term at a prorated price. Credits are separate, non-expiring purchases.

Configure provider secrets only in the API secret store:

- WaafiPay: `WAAFIPAY_API_URL`, `WAAFIPAY_MERCHANT_UID`, `WAAFIPAY_API_USER_ID`, `WAAFIPAY_API_KEY`.
- Premier: `PREMIER_WALLET_API_URL`, `PREMIER_WALLET_USERNAME`, `PREMIER_WALLET_PASSWORD`, `PREMIER_WALLET_MERCHANT_ID`, optional numeric `PREMIER_WALLET_MACHINE_ID` (default `1`).

URLs require HTTPS. No default live endpoint or credential is supplied. Missing configuration disables the corresponding provider. These clients follow the locally supplied domain-master WaafiPay/Premier service contracts; no real payment has been exercised here. Sandbox and merchant-account verification remain release checks.

An order is committed before calling the provider. The same request ID never charges again; an unresolved order blocks additional wallet payments for that billing account. Transport errors, malformed receipts, ambiguous declines and process interruption retain an unresolved order. Never automatically retry its charge.

Premier returns a transaction ID and is checked using `GetPaymentDetails`. The server verifies the transaction ID, amount and payer before granting access. The UI polls existing pending Premier transactions and restores their state after refresh. No verified WaafiPay lookup contract was available in the reference; unknown WaafiPay outcomes require merchant-portal reconciliation.

An administrator can record a verified outcome from `/admin/subscriptions` after the 10-minute approval window. Verify payer, exact amount, reference and transaction in the merchant portal, then record the transaction ID and evidence. The decision is stored on the order. This operation does not charge, cancel or refund funds. A mistaken merchant reconciliation is a financial incident, not a charge retry.

WaafiPay may wait up to six minutes for handset approval. A Worker request can outlive an attached client only within platform lifetime limits; the pending database order survives but completion is not guaranteed after disconnect. A durable Workflow is needed for guaranteed unattended completion. No route claims that `waitUntil` provides this guarantee. Refunds must be handled through the provider merchant portal; this integration does not initiate payouts.

Run wallet provider unit tests and `wallet-billing.integration.ts` against disposable local PostgreSQL. `e2e/postgres-wallet.spec.ts` verifies refresh/quarantine and Premier polling with intercepted provider-facing application responses; it never initiates real payments.
