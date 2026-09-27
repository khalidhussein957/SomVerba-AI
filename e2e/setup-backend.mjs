// One-time setup of the LOCAL end-to-end Convex backend (anonymous
// agent deployment in this checkout's .env.local). Never point this at
// a real deployment: it enables E2E_TEST (no email verification) and
// AI_FAKE (canned AI replies).
//
//   CONVEX_AGENT_MODE=anonymous npx convex dev   # in another terminal
//   node e2e/setup-backend.mjs
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { exportJWK, exportPKCS8, generateKeyPair } from "jose";

const envLocal = readFileSync(".env.local", "utf8");
if (!/CONVEX_DEPLOYMENT=anonymous:/.test(envLocal)) {
  throw new Error("Refusing: .env.local is not a local anonymous deployment.");
}

const { publicKey, privateKey } = await generateKeyPair("RS256", {
  extractable: true,
});
const privatePem = await exportPKCS8(privateKey);
const jwks = JSON.stringify({
  keys: [{ use: "sig", ...(await exportJWK(publicKey)) }],
});

const env = {
  JWT_PRIVATE_KEY: privatePem.trimEnd().replace(/\n/g, " "),
  JWKS: jwks,
  SITE_URL: "http://localhost:3100",
  E2E_TEST: "1",
  AI_FAKE: "1",
  // The research flow signs up as this admin to put itself on a paid
  // plan through the normal admin API.
  ADMIN_EMAILS: "e2e-admin@example.test",
  // The subscription flow's stub SNAP API (started inside the test)
  // and the secret the subscription and credits flows sign webhooks
  // with. Test values only.
  SNAP_API_BASE_URL: "http://127.0.0.1:4455",
  SNAP_SECRET_KEY: "sk_test_e2e",
  SNAP_WEBHOOK_SECRET: "whsec_e2e_local",
};
// The CLI via node, not npx: no shell, so values with spaces (the PEM)
// pass through intact on Windows too. Output is suppressed so the
// generated key never lands in a terminal or CI log.
for (const [name, value] of Object.entries(env)) {
  try {
    execFileSync(
      process.execPath,
      ["node_modules/convex/bin/main.js", "env", "set", name, "--", value],
      { stdio: "ignore", env: { ...process.env, CONVEX_AGENT_MODE: "anonymous" } },
    );
  } catch {
    throw new Error(`Failed to set ${name} (is \`convex dev\` running?)`);
  }
  console.log(`set ${name}`);
}
