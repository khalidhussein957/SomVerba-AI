import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
export default function setup() {
  execFileSync("bun", [fileURLToPath(new URL("../website/scripts/setup-postgres-e2e.ts", import.meta.url))], { stdio: "inherit" });
}
