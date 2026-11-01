function requireEnv(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(
      `SomVerba extension misconfigured: ${name} is not set. Add it to apps/extension/.env and rebuild.`
    )
  }
  return value
}

// Plasmo inlines process.env.PLASMO_PUBLIC_* at build time, so each
// must be referenced literally (not via process.env[name]).
export const WEB_URL = requireEnv(
  "PLASMO_PUBLIC_WEB_URL",
  process.env.PLASMO_PUBLIC_WEB_URL
)

export const API_URL = `${WEB_URL.replace(/\/$/, "")}/api/postgres/extension`

export const TOKEN_STORAGE_KEY = "somverba_extension_token"
