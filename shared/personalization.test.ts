import {expect, test} from "vitest";
import {personalizationDestination, personalizedPrompts, personalizationFields} from "./personalization";
import {z} from "zod";

test("personalization preserves paid-plan destinations and rejects external or looping redirects", () => {
  expect(personalizationDestination("/dashboard/subscription?checkout=pro&interval=year")).toBe("/dashboard/subscription?checkout=pro&interval=year");
  expect(personalizationDestination("/extension/connect?code=abc")).toBe("/extension/connect?code=abc");
  for (const value of [null, "https://evil.example", "//evil.example", "/onboarding", "/auth/sign-in", "/dashboard\\evil", "/dashboard/../onboarding", "/dashboard/%2e%2e/auth/sign-in", "/dashboard\n/evil"]) expect(personalizationDestination(value)).toBe("/dashboard");
});

test("preferences select real, deduplicated starter prompts and retain defaults for existing users", () => {
  expect(personalizedPrompts(null)).toEqual(["Help me outline a research paper", "Improve the clarity of my paragraph", "Help me develop a research question"]);
  expect(personalizedPrompts({primaryWork: "thesis", helpWith: ["outline", "citations"]})).toEqual(["Help me outline a thesis", "Help me identify claims that need citations", "Improve the clarity of my paragraph"]);
});

test("preference values are bounded and distinguish writing language from interface language", () => {
  const schema = z.object(personalizationFields).strict();
  expect(schema.parse({helpWith: ["writing", "papers"], writingLanguage: "both"}).writingLanguage).toBe("both");
  for (const data of [{writingLanguage: "xx"}, {helpWith: ["papers", "papers"]}, {primaryWork: "arbitrary"}, {userId: "someone-else"}]) expect(schema.safeParse(data).success).toBe(false);
});
