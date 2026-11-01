// @vitest-environment node
import {expect, test} from "vitest";
import {writingInput} from "./account";

test("completion requires all four answers while skipping and legacy profile patches remain supported", () => {
  expect(writingInput.safeParse({onboardingStatus: "completed"}).success).toBe(false);
  expect(writingInput.safeParse({role: "student", primaryWork: "thesis", helpWith: ["outline"], writingLanguage: "so", onboardingStatus: "completed"}).success).toBe(true);
  expect(writingInput.parse({onboardingStatus: "skipped"})).toEqual({onboardingStatus: "skipped"});
  expect(writingInput.parse({role: null, defaultTone: "academic"})).toEqual({role: null, defaultTone: "academic"});
  expect(writingInput.safeParse({userId: "another-user", role: "student"}).success).toBe(false);
});
