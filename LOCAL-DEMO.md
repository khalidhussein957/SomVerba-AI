# Disposable local demo

Install workspace dependencies with `pnpm install` and start Docker Desktop (or a local Docker Engine). The default Docker context must use a local socket; remote Docker contexts are rejected.

Run `pnpm bootstrap:dev`, then `pnpm dev:demo`. The first command creates a new PostgreSQL 16 container on a randomly allocated loopback port, applies migrations and creates a verified `demo@example.test` account. Read its generated password from the ignored `.env.demo.json` file. Credentials are never printed. The second command serves the website at `http://localhost:3310` and removes that demo database when the process exits. Running `dev:demo` without an existing demo prepares one automatically.

`pnpm demo:stop` removes only the container whose ID, name, ownership label and local port match the saved record. Use it after an interrupted shell or machine restart. Do not delete the ownership record before cleanup. No remote database, existing Docker volume or `.env.local` file is modified. Demo data is disposable; do not use it for real work.

If Docker Desktop was restarted, `pnpm dev:demo` restarts the owned demo container and updates its temporary local port while preserving its data. If Docker reports an HTTP 500, wait until `docker --context default info` succeeds, then retry. The script verifies container ownership and loopback binding before resuming.

The demo deliberately disables inherited provider credentials and `.env` provider defaults. Login and local editing work; new signups, reset emails, OAuth, paid AI and payment checkout need separately configured providers and are not certified by this demo. It does not pretend to deliver emails, generate live AI responses or accept payments.

Run bootstrap safeguard tests with `node --test scripts/local-dev.test.mjs`.
