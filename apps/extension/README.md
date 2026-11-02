# SomVerba browser extension

The Plasmo extension brings SomVerba writing assistance into the browser. It
connects to the website API through one-time exchange codes and revocable
extension tokens. It does not connect directly to PostgreSQL or R2.

## Development

Use Node.js 24 and pnpm 11.16.0. Run commands from the repository root and install
dependencies there only:

```sh
pnpm install --frozen-lockfile
pnpm --filter som-verba-ai dev
```

Before starting, copy `.env.example` to `.env.development.local` in this folder if
absent. Set `PLASMO_PUBLIC_WEB_URL` to the website origin, such as
`http://localhost:3000`, and start the website separately.

Open Chrome's extension management page, enable developer mode and load unpacked
`apps/extension/build/chrome-mv3-dev`. Copy its extension ID into the website's
`NEXT_PUBLIC_EXTENSION_IDS` build setting and the API runtime allowlist. Rebuild
or restart the website after changing public settings.

## Configuration

| File | Purpose |
| --- | --- |
| `.env.example` | Local website origin template |
| `.env.production.example` | Release build origin template |
| `package.json` | Plasmo scripts and manifest permissions |
| `lib/config.ts` | Validated public application configuration |

`PLASMO_PUBLIC_WEB_URL` is compiled into the extension and its manifest's
`host_permissions` and `externally_connectable`. Use the exact website origin
without a locale path. Changes require rebuilding. A staging site or branch
preview needs a corresponding extension build and allowed extension ID.

Every value shipped inside an extension is public. Never add database passwords,
auth signing secrets, AI provider keys, payment keys or R2 credentials. This app
does not use Wrangler and has no `.dev.vars` file.

## Release build

Copy `.env.production.example` to `.env.production.local` if absent and replace
the example origin. Then run from the repository root:

```sh
pnpm --filter som-verba-ai typecheck
pnpm --filter som-verba-ai build
pnpm --filter som-verba-ai package
```

The Chrome release bundle is under `apps/extension/build/chrome-mv3-prod`.
Building and packaging do not publish it. Browser store submission remains a
separate manual release step. Set the website's public Chrome Store URL after
publication.

See the [root README](../../README.md), [website README](../website/README.md)
and [database/auth guide](../../NEON-MIGRATION.md) for the application setup.
