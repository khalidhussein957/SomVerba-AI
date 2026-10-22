// @vitest-environment node
import { expect, test, vi } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { startBackend } from "./start-backend.mjs";

test.each(["CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT_TOKEN", "CONVEX_SELF_HOSTED_URL", "CONVEX_SELF_HOSTED_ADMIN_KEY", "CONVEX_DEPLOYMENT"])("startup refuses %s in the shell or either dotenv file", name => {
  for (const location of ["shell", ".env", ".env.local"]) {
    const run = vi.fn();
    const sources = location === ".env" ? [`${name}=cloud`, ""] : location === ".env.local" ? ["", `${name}=cloud`] : ["", ""];
    expect(() => startBackend({ sources, inherited: location === "shell" ? { [name]: "cloud" } : {}, run })).toThrow("Refusing");
    expect(run).not.toHaveBeenCalled();
  }
});
test("startup refuses conflicting anonymous selections", () => {
  const run = vi.fn();
  expect(() => startBackend({ sources: ["CONVEX_DEPLOYMENT=anonymous:anonymous-a", "CONVEX_DEPLOYMENT=anonymous:anonymous-b"], inherited: {}, run })).toThrow("Refusing");
  expect(run).not.toHaveBeenCalled();
});
test.each([{ sources: [] }, { sources: ['CONVEX_DEPLOYMENT="anonymous:anonymous-existing" # local'] }])("startup pins a local target for fresh and existing checkouts: %j", ({ sources }) => {
  let file = "";
  const run = vi.fn((_exe, args, options) => {
    file = args[args.indexOf("--env-file") + 1];
    expect(readFileSync(file, "utf8")).toBe(`CONVEX_DEPLOYMENT=anonymous:anonymous-${sources.length ? "existing" : "agent"}\n`);
    expect(args).toContain("dev");
    expect(args).toContain("3210");
    expect(args).toContain("3211");
    expect(options.env.CONVEX_AGENT_MODE).toBe("anonymous");
    return { status: 0 };
  });
  startBackend({ sources, inherited: {}, run });
  expect(run).toHaveBeenCalledOnce();
  expect(existsSync(file)).toBe(false);
});
test("startup failure removes the temporary target file", () => {
  let file = "";
  expect(() => startBackend({ sources: [], inherited: {}, run: (_exe, args) => {
    file = args[args.indexOf("--env-file") + 1];
    return { status: 1 };
  } })).toThrow("stopped unsuccessfully");
  expect(existsSync(file)).toBe(false);
});
