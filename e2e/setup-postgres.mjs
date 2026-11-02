import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
export default function setup() {
  execFileSync(process.execPath, [fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url)), fileURLToPath(new URL("../apps/website/scripts/setup-postgres-e2e.ts", import.meta.url))], { stdio: "inherit" });
}
