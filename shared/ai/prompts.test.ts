import {describe,expect,test} from "vitest";
describe("prompt registry hashes", () => {
  test("hashPromptSystem is deterministic and change-sensitive", async () => {
    const { hashPromptSystem, PROMPTS } = await import("./prompts");
    const stableIds = Object.keys(PROMPTS) as Array<keyof typeof PROMPTS>;
    // Every prompt's hash must be stable across calls.
    for (const id of stableIds) {
      const p = PROMPTS[id];
      expect(hashPromptSystem(p.system)).toBe(hashPromptSystem(p.system));
    }
    // Changing a single character changes the hash — no silent drift.
    const base = "You are a helpful writing assistant.";
    expect(hashPromptSystem(base)).not.toBe(
      hashPromptSystem(`${base} `),
    );
  });
});
