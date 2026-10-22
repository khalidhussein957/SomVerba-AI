import { afterEach, expect, test, vi } from "vitest";
import { fakeReply } from "./providerStreams";
import { getPrompt } from "./prompts";
import { parseProposalJson } from "./projectActionsParse";
afterEach(() => vi.unstubAllEnvs());
test("proposal fixture is valid and only active when fake AI is enabled", () => {
  const prompt = getPrompt("project.proposal.v1");
  vi.stubEnv("AI_FAKE", "");
  expect(fakeReply(prompt.system, "{}")).toBeNull();
  vi.stubEnv("AI_FAKE", "1");
  const proposal = parseProposalJson(fakeReply(prompt.system, "{}")!);
  expect(proposal.objectives).toHaveLength(2);
  expect(proposal.questions).toHaveLength(2);
  expect(proposal.assumptions).not.toHaveLength(0);
  expect(proposal.nextSteps).not.toHaveLength(0);
});
