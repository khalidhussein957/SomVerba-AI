import {useUiText} from "@/i18n/use-ui-text";
import {Link as Link} from "@/i18n/navigation";
import {
  ArrowUpRight,
  BookOpen,
  FileText,
  MessageSquare,
  Check,
} from "lucide-react";

export function LandingWorkspace() {
  const ui = useUiText();

  return (
    <section className="sv-workspace-story" aria-labelledby="workspace-title">
      <div className="sv-story-heading">
        <h2 id="workspace-title">
          {ui("Your draft. Your sources.")}<br />
          {ui("One place to work.")}</h2>
        <p>
          {ui("SomVerba brings academic writing, research materials, and AI assistance into your workspace. Keep developing your argument while your sources and feedback stay close.")}</p>
      </div>
      <div
        className="sv-workspace-preview"
        aria-label={ui("Illustrative SomVerba workspace")}
      >
        <div className="sv-workspace-bar">
          <span>
            <FileText size={15} />{ui(" Research proposal")}</span>
          <span>{ui("Illustrative workspace")}</span>
        </div>
        <div className="sv-workspace-body">
          <aside className="sv-workspace-index">
            <strong>{ui("Your workspace")}</strong>
            <span className="sv-workspace-current">
              <FileText size={14} />{ui(" Research proposal")}</span>
            <span>
              <BookOpen size={14} />{ui(" Sources + files")}</span>
            <span>
              <MessageSquare size={14} />{ui(" AI assistant")}</span>
            <div>
              <strong>{ui("In this draft")}</strong>
              <a href="#writing-tools">{ui("Introduction")}</a>
              <a href="#writing-tools">{ui("Research objectives")}</a>
              <a href="#writing-tools">{ui("Methodology")}</a>
            </div>
          </aside>
          <div className="sv-workspace-paper">
            <span>{ui("RESEARCH PROPOSAL")}</span>
            <h3>
              {ui("Understanding access")}<br />
              {ui("to education")}</h3>
            <h4>{ui("Introduction")}</h4>
            <p>
              {ui("Access to education is shaped by the resources available to learners, their schools, and their communities.")}</p>
            <h4>{ui("Research objectives")}</h4>
            <p>
              {ui("This study explores the barriers students face and the approaches teachers use to support them.")}</p>
            <a href="#search-papers">
              {ui("Find sources to support your argument ")}<ArrowUpRight size={14} />
            </a>
          </div>
          <aside className="sv-workspace-help">
            <strong>{ui("Keep your work connected")}</strong>
            <div>
              <BookOpen size={17} />
              <h4>{ui("Sources beside your draft")}</h4>
              <p>{ui("Save papers and reports to your workspace library.")}</p>
            </div>
            <div>
              <MessageSquare size={17} />
              <h4>{ui("Help when you need it")}</h4>
              <p>
                {ui("Ask for help with a paragraph, a research question, or your structure.")}</p>
            </div>
            <a href="#how-it-works">
              {ui("Explore the tools ")}<ArrowUpRight size={14} />
            </a>
          </aside>
        </div>
      </div>
      <p className="sv-workspace-caption">
        {ui("A simplified view of the workflow. Your documents and sources are managed inside your account.")}</p>
    </section>
  );
}

export function LandingGettingStarted() {
  const ui = useUiText();

  const steps = [
    [
      "Bring your question",
      "Describe what you are working on in the box above. Sign in, choose a paid plan, and open your saved request in the AI assistant.",
    ],
    [
      "Build your draft and library",
      "Create your document, search for academic papers, and upload your own research reports. Save the sources you want to work with.",
    ],
    [
      "Check, cite, and review",
      "Review grammar suggestions, insert citations from saved sources, and discuss revisions with collaborators before finishing your draft.",
    ],
  ];
  return (
    <section className="sv-start-story" aria-labelledby="start-title">
      <div className="sv-story-heading">
        <h2 id="start-title">
          {ui("Start with a question.")}<br />
          {ui("Develop it into your next draft.")}</h2>
        <p>
          {ui("You decide what to write, which sources to use, and which suggestions belong in your work.")}</p>
      </div>
      <ol>
        {steps.map(([title, description], index) => (
          <li key={title}>
            <span>{index + 1}</span>
            <h3>{ui(title)}</h3>
            <p>{ui(description)}</p>
          </li>
        ))}
      </ol>
      <a className="sv-story-text-link" href="#research-prompt">
        {ui("Start with your idea ")}<ArrowUpRight size={16} />
      </a>
    </section>
  );
}

const tools: [string, string, string, string[]][] = [
  [
    "AI writing assistance",
    "Work through the paragraph in front of you.",
    "Ask the assistant to help develop a research question, explain an idea, or improve a draft. Review the response and decide how to use it in your document.",
    [
      "Develop ideas and document structure",
      "Improve wording with your own review",
      "Use saved research as additional context",
    ],
  ],
  [
    "Research library",
    "Keep the sources you actually use.",
    "Search Crossref, OpenAlex, arXiv, and Semantic Scholar. Review a paper’s details and save useful results. Add text-based PDF or DOCX reports so their readable text can be processed into your library.",
    [
      "Search academic sources by topic",
      "Save paper details in your workspace",
      "Upload and process your own reports",
    ],
  ],
  [
    "Grammar and citations",
    "Make each revision a deliberate choice.",
    "Run a grammar check, inspect the original text and suggested correction, then apply or dismiss it. Insert citations from saved sources using the format your document needs.",
    [
      "Review suggestions before applying them",
      "APA, MLA, Chicago, and IEEE styles",
      "Format references from saved source details",
    ],
  ],
  [
    "Shared review",
    "Keep the discussion with the document.",
    "Share your document with collaborators and discuss specific passages in comment threads. Reply to feedback, revise the draft, and resolve the conversation when the issue is addressed.",
    [
      "Comments attached to selected text",
      "Replies and resolved threads",
      "Shared documents and workspace collaboration",
    ],
  ],
];
export function LandingToolDetails() {
  const ui = useUiText();

  return (
    <section
      id="writing-tools"
      className="sv-tools-story"
      aria-labelledby="tools-title"
    >
      <div className="sv-story-heading">
        <h2 id="tools-title">{ui("What you can do with SomVerba.")}</h2>
        <p>
          {ui("A closer look at the tools behind the examples, and where they fit into your work.")}</p>
      </div>
      <div className="sv-tool-details">
        {tools.map(([name, title, description, points]) => (
          <article key={name as string}>
            <div>
              <span className="sv-tool-name">{ui(name)}</span>
              <h3>{ui(title)}</h3>
            </div>
            <div>
              <p>{ui(description)}</p>
              <ul>
                {(points as string[]).map((point) => (
                  <li key={point}>
                    <Check size={15} aria-hidden />
                    {ui(point)}
                  </li>
                ))}
              </ul>
            </div>
          </article>
        ))}
      </div>
      <div className="sv-source-note">
        <BookOpen size={23} aria-hidden />
        <div>
          <h3>{ui("Your judgment stays part of the process.")}</h3>
          <p>
            {ui("AI suggestions can be incomplete or incorrect. Read the source, check that it supports your claim, and verify citation details before submitting. A formatted reference is a starting point for your review.")}</p>
        </div>
      </div>
    </section>
  );
}

export function LandingUseCases() {
  const ui = useUiText();

  return (
    <section className="sv-use-story" aria-labelledby="use-title">
      <div>
        <h2 id="use-title">
          {ui("Built around")}<br />
          {ui("academic work.")}</h2>
        <p>
          {ui("Use the same workspace as your project grows from an initial question into a draft you can share.")}</p>
      </div>
      <dl>
        <div>
          <dt>{ui("Students")}</dt>
          <dd>
            {ui("Develop a proposal, organise a thesis chapter, or improve an academic assignment. Bring your own ideas and use assistance where you need it.")}</dd>
        </div>
        <div>
          <dt>{ui("Researchers")}</dt>
          <dd>
            {ui("Collect sources, work through a literature review, and connect your reading to your writing without losing your research materials.")}</dd>
        </div>
        <div>
          <dt>{ui("Supervisors and teams")}</dt>
          <dd>
            {ui("Review shared drafts, leave feedback on a passage, and keep revision discussions connected to the document.")}</dd>
        </div>
      </dl>
    </section>
  );
}

export function LandingClosing() {
  const ui = useUiText();

  return (
    <section className="sv-closing-story" aria-labelledby="closing-title">
      <h2 id="closing-title">
        {ui("Give your next idea")}<br />{ui("a place to grow.")}</h2>
      <p>
        {ui("Bring a question, a paragraph, or the draft you have been meaning to start.")}</p>
      <a href="#research-prompt" className="sv-story-primary">
        {ui("Start your draft ")}<ArrowUpRight size={17} />
      </a>
      <span>{ui("Sign in to continue. A paid plan is required for AI access.")}</span>
      <Link href="#pricing" className="sv-story-text-link">
        {ui("Compare paid plans")}</Link>
    </section>
  );
}
