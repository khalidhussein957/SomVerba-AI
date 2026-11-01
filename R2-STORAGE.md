# Private file storage

Original file bytes now go to a private Cloudflare R2 bucket. PostgreSQL keeps
ownership, document/workspace links, processing status, MIME type, size and the
opaque object key. Document content, extracted research text, citations and
report evidence remain PostgreSQL application data with existing collaboration
permissions.

## Access rules

- Every browser upload and download uses authenticated, same-origin API routes.
- Only the uploader and application administrators can read, retry processing or
  remove an original file. A workspace editor or workspace administrator does
  not automatically become an application administrator.
- Application admins use the existing verified email allowlist or
  `sv_user_admins` membership. File IDs or object keys do not grant access.
- Uploaders must still have the required document/workspace membership. A
  removed member cannot use an old file URL to bypass membership revocation.
- Download responses use `private, no-store`, vary by Cookie/Authorization and
  set `nosniff`. Non-image downloads are attachments. No public or presigned R2
  URLs are returned. Keys and credentials are never accepted from the browser.
- Consequently, collaborators cannot display another uploader's original image
  inside a shared document. This follows the requested owner/admin-only rule.
  Shared document text and extracted evidence remain collaborative.

## Audit coverage

| Flow | Storage and processing |
| --- | --- |
| Editor image insertion | Private R2; PNG, JPEG and WebP signatures checked |
| PDF/DOCX Library uploads | Private R2; PDF text extraction and Mammoth DOCX extraction read R2 bytes |
| DOCX document import | Temporary original in R2; removed after successful conversion; embedded images become private R2 files |
| Google Docs import | Existing restricted Google export fetch; imported embedded images become private R2 files |
| Legacy defence report upload | Original text file in R2; extracted report text remains shared evidence in PostgreSQL |
| RIS/BibTeX import | Parsed reference records, not retained original files |
| Generated DOCX/PDF/JSON exports | Generated downloads, not stored uploaded files |
| Avatar URLs | Existing auth-provider image references; no avatar-upload service exists |
| File deletion and document/workspace cascades | SQL trigger queues R2 deletion durably |
| Account deletion | Existing record-retention policy preserved; cascaded/deleted files queue cleanup |
| Storage quota | Byte-size metadata plus legacy bytes, under existing account transaction locks |

The file endpoint enforces 10 MiB per upload and one-use, user-bound expiring
upload tokens. Existing DOCX conversion and extracted-text limits still apply.
Scanned PDF OCR and new file formats are outside this change. The image picker
now matches the backend's supported formats.

## Deployment configuration

1. Enable R2 in the intended Cloudflare account. At implementation time the CLI's
   logged-in account returned error 10042 because R2 was not enabled. No bucket
   was created, deployment performed or live files migrated.
2. Create a private bucket named `somverba-private-files`, or change
   `apps/api/wrangler.jsonc` to the chosen existing bucket. Keep the public
   `r2.dev` URL disabled and do not attach public custom domains. Do not reuse
   a public asset bucket. Browser CORS is unnecessary because only the API
   Worker contacts R2.
3. The API Worker uses the `FILES` R2 binding. The web Worker continues forwarding
   authenticated file requests through its existing API service binding.
4. Embedded Node development and the migration command use server-only
   `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, `R2_ACCESS_KEY_ID` and
   `R2_SECRET_ACCESS_KEY`. Use bucket-scoped Object Read & Write credentials.
   Store these in `apps/website/.env.local`, never `NEXT_PUBLIC_*` variables or Git.
   Production Workers need only the bucket binding, not S3 credentials.
5. Review and apply the additive database migration before deploying this code:

   ```sh
   pnpm --filter website db:migrate
   pnpm --filter website db:migrate --apply
   ```

Missing storage configuration fails closed with 503 for new uploads. It does
not silently store new files in PostgreSQL.

## Existing files and cleanup

Old `sv_editor_uploads.bytes` rows remain readable under the new access policy.
Migrate them explicitly after configuring R2:

```sh
pnpm --filter website files:migrate-r2
pnpm --filter website files:migrate-r2 --apply
```

The first command reports the target and count. Each apply run migrates at most
100 files. Repeat until zero remain. Each object is read back and compared by
SHA-256 before the transaction clears the database bytes. Failed verification
retains the database copy. Historical structured report text, document JSON and
inline images already stored in old document versions are retained application
data; this backfill does not rewrite document history.

Failed uploads and explicit file deletions use `sv_file_deletions`. Scheduled
maintenance retries the queue after a one-hour grace period and checks for live
references before deleting an object. Database triggers also cover cascades.
New temporary import originals and extracted images have an explicit 24-hour
import staging deadline. Both new-document imports and collaborative saves
finalize image ownership and document/workspace links in the save transaction.
Unfinished imports expire and enter the durable R2 cleanup queue; finalized
images have no staging deadline. Images cannot be attached after expiry.
The temporary original and extracted images share a quota reservation, charged
at the larger of their sizes, until conversion releases the original.
R2 cleanup failures are reported without blocking AI refunds or token cleanup.

Upload-token expiry alone never deletes an uploaded file. Do not add an R2 lifecycle
rule that deletes live objects by age, or empty the queue manually.

## Checks

```sh
pnpm exec vitest run apps/website/src/server/postgres/file-storage.test.ts
pnpm test:postgres
pnpm --dir apps/api exec node test/r2-runtime.mjs
pnpm --filter @somverba/api build
```

Database tests use only disposable local PostgreSQL and in-memory file objects.
The runtime smoke uses the actual local Workerd R2 emulator and synthetic
configuration, never a remote bucket. Staging must additionally verify two
different users, an application admin, revoked memberships, upload quotas,
PDF/DOCX processing and cascade cleanup against the configured private bucket.

The implementation follows Cloudflare's
[R2 Worker bindings](https://developers.cloudflare.com/r2/api/workers/workers-api-usage/)
and [R2 Worker API](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/).
