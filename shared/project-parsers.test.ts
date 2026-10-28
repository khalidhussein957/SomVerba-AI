import {describe,expect,test} from "vitest";
import {parseEvidenceJson,parseOutlineJson,parseReviewJson,parseProposalJson} from "./project-parsers";
describe("JSON parsers", () => {
  test("parseOutlineJson strips fences and clamps targetWordCount", () => {
    const raw = "```json\n" +
      JSON.stringify({
        sections: [
          { title: "  Intro  ", objective: "  hello  ", targetWordCount: 1234.7 },
          { title: "", objective: "" },
        ],
      }) +
      "\n```";
    const parsed = parseOutlineJson(raw);
    expect(parsed).toHaveLength(2);
    expect(parsed[0].title).toBe("Intro");
    expect(parsed[0].objective).toBe("hello");
    expect(parsed[0].targetWordCount).toBe(1235);
    expect(parsed[1].title).toBe("Untitled section");
    expect(parsed[1].objective).toBeUndefined();
  });

  test("parseOutlineJson returns [] when sections field missing", () => {
    expect(parseOutlineJson("{}")).toEqual([]);
  });

  test("parseOutlineJson throws on malformed JSON", () => {
    expect(() => parseOutlineJson("not json {")).toThrow(/invalid JSON/i);
  });

  test("parseEvidenceJson coerces unknown roles and clamps confidence", () => {
    const parsed = parseEvidenceJson(
      JSON.stringify({
        role: "unknown-role",
        confidence: 5,
        quote: "x".repeat(500),
        notes: "n",
      }),
    );
    expect(parsed.role).toBe("unrelated");
    expect(parsed.confidence).toBe(1);
    expect(parsed.quote).toHaveLength(300);
    expect(parsed.notes).toBe("n");
  });

  test("parseEvidenceJson accepts negative confidence and clamps to 0", () => {
    const parsed = parseEvidenceJson(
      JSON.stringify({ role: "supporting", confidence: -0.5 }),
    );
    expect(parsed.confidence).toBe(0);
    expect(parsed.role).toBe("supporting");
  });

  test("parseEvidenceJson throws on malformed JSON", () => {
    expect(() => parseEvidenceJson("nope")).toThrow(/invalid JSON/i);
  });

  test("parseReviewJson clamps scores and averages missing overall", () => {
    const parsed = parseReviewJson(
      JSON.stringify({
        summary: "ok",
        dimensions: [
          { dimension: "grammar", score: 15, findings: ["f"], suggestions: [] },
          { dimension: "flow", score: -1, findings: [], suggestions: ["s"] },
        ],
      }),
    );
    expect(parsed.dimensions[0].score).toBe(10);
    expect(parsed.dimensions[1].score).toBe(0);
    // Average of the clamped scores → 5.
    expect(parsed.overallScore).toBe(5);
    expect(parsed.summary).toBe("ok");
  });

  test("parseReviewJson throws on malformed JSON", () => {
    expect(() => parseReviewJson("{{{")).toThrow(/invalid JSON/i);
  });
});


const proposal = { objectives:["Assess the relationship between water access and attendance"], questions:["How does water access relate to attendance?"],
  methodology:"Subject to access and ethics approval, analyze anonymized records using a documented sampling and analysis plan.",
  assumptions:["Confirm access to records; location and sample size are undecided."], nextSteps:["Discuss feasible access and ethics with the supervisor."] };

test("multiline proposal suggestions normalize to one objective/question pair", () => {
  const parsed = parseProposalJson(JSON.stringify({ ...proposal, objectives: ["Assess water\n access"], questions: ["How does water\r\naccess matter?"] }));
  expect(parsed.objectives).toEqual(["Assess water access"]);
  expect(parsed.questions).toEqual(["How does water access matter?"]);
});

test("proposal parser rejects mismatched, empty and oversized fields and accepts fenced JSON",()=> {
  expect(parseProposalJson("```json\n"+JSON.stringify(proposal)+"\n```")).toEqual(proposal);
  for(const value of [null,[],{...proposal,questions:[]},{...proposal,questions:["one","two"]},{...proposal,methodology:" "},{...proposal,methodology:"x".repeat(8001)},{...proposal,objectives:[42]},{...proposal,nextSteps:[]}]) {
    expect(()=>parseProposalJson(JSON.stringify(value))).toThrow();
  }
});
