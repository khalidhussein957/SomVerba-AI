import { spawnSync } from "node:child_process";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";
import { localSetupEnvironment } from "./setup-backend.mjs";

function optionalEnv(path) {
  try { return readFileSync(path, "utf8"); }
  catch (error) { if (error.code === "ENOENT") return ""; throw error; }
}

export function startBackend({ sources = [optionalEnv(".env"), optionalEnv(".env.local")], inherited = process.env, run = spawnSync } = {}) {
  const configs = sources.map(source => parseEnv(source));
  const deployment = inherited.CONVEX_DEPLOYMENT || configs.find(config => config.CONVEX_DEPLOYMENT)?.CONVEX_DEPLOYMENT || "anonymous:anonymous-agent";
  const selection = localSetupEnvironment(`CONVEX_DEPLOYMENT=${deployment}`, inherited);
  // Check every source, including values hidden by dotenv precedence. Refuse
  // before invoking Convex or writing anything into the checkout.
  for (const source of sources) {
    if (localSetupEnvironment(`CONVEX_DEPLOYMENT=${deployment}\n${source}`, inherited) !== selection) {
      throw new Error("Refusing: conflicting deployment files.");
    }
  }
  const directory = mkdtempSync(join(tmpdir(), "somverba-e2e-start-"));
  try {
    const targetFile = join(directory, "local.env");
    writeFileSync(targetFile, selection);
    console.log(`target: local-anonymous (${deployment.slice("anonymous:".length)})`);
    const result = run(process.execPath, ["node_modules/convex/bin/main.js", "dev", "--env-file", targetFile,
      "--local-cloud-port", "3210", "--local-site-port", "3211"], {
      stdio: "inherit", env: { ...inherited, CONVEX_AGENT_MODE: "anonymous" },
    });
    if (result.error || result.status !== 0) throw new Error("Local test backend stopped unsuccessfully.");
  } finally { rmSync(directory, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { startBackend(); } catch (error) { console.error(error.message); process.exitCode = 1; }
}
