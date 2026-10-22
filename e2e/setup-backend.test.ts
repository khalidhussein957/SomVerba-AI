// @vitest-environment node
import { expect, test, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { localSetupEnvironment, setupBackend } from "./setup-backend.mjs";

const local = 'CONVEX_DEPLOYMENT="anonymous:anonymous-local-test" # local backend';
test.each([
  "CONVEX_DEPLOYMENT=anonymous:cloud-name-123",
  "# CONVEX_DEPLOYMENT=anonymous:commented\nCONVEX_DEPLOYMENT=dev:cloud",
  "OTHER=CONVEX_DEPLOYMENT=anonymous:decoy",
  "CONVEX_DEPLOYMENT=anonymous:local\nCONVEX_DEPLOYMENT=prod:cloud",
])("rejects misleading deployment declarations before running commands: %s", async source => {
  const run = vi.fn();
  await expect(setupBackend({ source, inherited: {}, run })).rejects.toThrow("Refusing");
  expect(run).not.toHaveBeenCalled();
});
test.each(["CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT_TOKEN", "CONVEX_SELF_HOSTED_URL", "CONVEX_SELF_HOSTED_ADMIN_KEY", "CONVEX_DEPLOYMENT"])("rejects inherited %s before any mutation", async name => {
  const run = vi.fn();
  await expect(setupBackend({ source: local, inherited: { [name]: "cloud-value" }, run })).rejects.toThrow("Refusing");
  expect(run).not.toHaveBeenCalled();
  expect(() => localSetupEnvironment(`${local}\n${name}=cloud-value`, {})).toThrow("Refusing");
});
test("every write pins a sanitized anonymous target and removes the temporary file", async () => {
  const files: string[] = [];
  const run = vi.fn((_executable, args) => {
    const file = args[args.indexOf("--env-file") + 1];
    files.push(file);
    expect(readFileSync(file, "utf8")).toBe("CONVEX_DEPLOYMENT=anonymous:anonymous-local-test\n");
    expect(args.slice(1, 3)).toEqual(["env", "set"]);
  });
  await setupBackend({ source: local, inherited: {}, run });
  expect(run).toHaveBeenCalledTimes(9);
  expect(files.every(file => !existsSync(file))).toBe(true);
});
test("CLI failure cleans up selection and does not expose secret output", async () => {
  let file = "";
  await expect(setupBackend({ source: local, inherited: {}, run: (_exe, args) => {
    file = args[args.indexOf("--env-file") + 1];
    throw new Error("private-secret-output");
  } })).rejects.toThrow(/^Failed to set JWT_PRIVATE_KEY/);
  expect(existsSync(file)).toBe(false);
});
