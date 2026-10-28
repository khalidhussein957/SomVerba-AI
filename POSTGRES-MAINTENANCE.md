# PostgreSQL maintenance

Apply the PostgreSQL migrations before enabling the schedule. Set
`NEON_MAINTENANCE_SECRET` to a random secret of at least 32 characters in both
the application server and your scheduler's secret store. Never use a public
`NEXT_PUBLIC_` variable or include the secret in a URL.

Configure your hosting scheduler to send an HTTPS `POST` to
`https://YOUR_DOMAIN/api/postgres/maintenance` with the header
`Authorization: Bearer <secret-from-secret-store>`. No request body is required.
This file does not create or enable any schedule.

Run once per minute to promptly refund expired AI reservations and process a
bounded backlog. A daily call is sufficient for ordinary retention cleanup,
but abandoned AI reservations then wait until that call or the user's next
request. Every call handles at most 100 rows per cleanup category and scans
at most 100 claims; repeat calls are safe. `morePossible: true` means another
batch may be useful. Claim scans persist their position across calls, including
when no claims are deleted. Ensure the cadence scans the entire claim table
within the retention period.

The job removes expired workspace/organization invitations and extension
codes/tokens, notifications and document mentions older than 90 days, and cursors idle for a day.
It marks pending credit orders older than a day as expired without removing
payment records; a subsequently verified payment can still fulfill its order.
Expired AI requests are failed and their original allowance or prepaid credit
reservation is refunded exactly once.

Claim marks are checked against current document contents under a document
lock. An absent mark starts a grace period; only claims absent for more than
one day are removed. A restored mark clears the grace period. Recently created
claims are protected while their editor marks are being saved.

Monitor non-2xx responses and repeated `morePossible` results. An unconfigured
secret returns 503, incorrect credentials return 401, and no GET endpoint is
provided. Retry transient database errors on the next scheduled run. Never
log authorization headers. Rotation requires updating the application and
scheduler secrets together. Keep the endpoint available only over HTTPS in
production; no public job control or browser session grants access.
