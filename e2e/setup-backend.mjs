// One-time setup of the LOCAL end-to-end Convex backend (anonymous
// agent deployment in this checkout's .env.local). Never point this at
// a real deployment: it enables E2E_TEST (no email verification) and
// AI_FAKE (canned AI replies).
//
//   node e2e/start-backend.mjs   # in another terminal
//   node e2e/setup-backend.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { exportJWK, exportPKCS8, generateKeyPair } from "jose";

// Explicit --env-file prevents both inherited variables and .env fallback from
// changing the CLI target. Validate first, before generating keys or invoking CLI.
export function localSetupEnvironment(source, inherited) {
  const config = parseEnv(source);
  const deployment = config.CONVEX_DEPLOYMENT;
  // The CLI identifies anonymous targets by the name, not the type prefix.
  if (!/^anonymous:anonymous-[A-Za-z0-9_-]+$/.test(deployment ?? "")) {
    throw new Error("Refusing: .env.local is not a local anonymous deployment.");
  }
  for (const values of [config, inherited]) {
    for (const name of ["CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT_TOKEN", "CONVEX_SELF_HOSTED_URL", "CONVEX_SELF_HOSTED_ADMIN_KEY"]) {
      if (values[name]) throw new Error(`Refusing: conflicting ${name} is set.`);
    }
    if (values.CONVEX_DEPLOYMENT && values.CONVEX_DEPLOYMENT !== deployment) {
      throw new Error("Refusing: conflicting CONVEX_DEPLOYMENT is set.");
    }
  }
  return `CONVEX_DEPLOYMENT=${deployment}\n`;
}

export async function setupBackend({ source = readFileSync(".env.local", "utf8"), inherited = process.env, run = execFileSync } = {}) {
  const selection = localSetupEnvironment(source, inherited);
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
  const directory = mkdtempSync(join(tmpdir(), "somverba-e2e-target-"));
  const targetFile = join(directory, "local.env");
  try {
    writeFileSync(targetFile, selection);
    for (const [name, value] of Object.entries(env)) {
      try {
        run(
          process.execPath,
          ["node_modules/convex/bin/main.js", "env", "set", name, "--env-file", targetFile, "--", value],
          { stdio: "ignore", env: { ...inherited, CONVEX_AGENT_MODE: "anonymous" } },
        );
      } catch {
        throw new Error(`Failed to set ${name} (is \`convex dev\` running?)`);
      }
      console.log(`set ${name}`);
    }
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await setupBackend();
}
