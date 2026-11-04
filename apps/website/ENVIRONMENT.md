# Additional environment settings

The `.env.example` contains only the settings for email/password accounts and Free-plan AI, including the Word add-in. Copy it to `.env.local` and supply real credentials. For local Word testing, use `NEON_AUTH_URL=https://localhost:3000`.

Add settings below to `.env.local` only when using the corresponding features. These are feature requirements, not obsolete variables: uploads need private R2 storage; paid plans using direct Gemini need `GEMINI_API_KEY`; OAuth needs the selected provider pair; purchases need the selected payment provider credentials; scheduled maintenance needs its secret. `SITE_URL` falls back to `NEON_AUTH_URL`; the default AI model and Premier machine ID already have code defaults. Extension IDs are for browser-extension connection, not the Word connection flow.

```dotenv
SITE_URL=http://localhost:3000
SOMVERBA_API_ORIGIN=
NEON_GOOGLE_CLIENT_ID=
NEON_GOOGLE_CLIENT_SECRET=
NEON_GITHUB_CLIENT_ID=
NEON_GITHUB_CLIENT_SECRET=
NEON_ADMIN_EMAILS=
OPENAI_API_KEY=
ANTHROPIC_API_KEY=
GEMINI_API_KEY=
AI_DEFAULT_MODEL=openrouter/google/gemini-2.5-flash-lite
NEXT_PUBLIC_EXTENSION_IDS=
NEXT_PUBLIC_CHROME_STORE_URL=
SNAP_API_BASE_URL=
SNAP_HOSTED_BASE_URL=
SNAP_SECRET_KEY=
SNAP_WEBHOOK_SECRET=
WAAFIPAY_API_URL=
WAAFIPAY_MERCHANT_UID=
WAAFIPAY_API_USER_ID=
WAAFIPAY_API_KEY=
PREMIER_WALLET_API_URL=
PREMIER_WALLET_USERNAME=
PREMIER_WALLET_PASSWORD=
PREMIER_WALLET_MERCHANT_ID=
PREMIER_WALLET_MACHINE_ID=1
NEON_MAINTENANCE_SECRET=
```

For split Cloudflare Workers use the API and website `.env.production.example` files and CLOUDFLARE.md at the repository root. Do not put API secrets into the website Worker.
