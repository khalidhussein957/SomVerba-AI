"use client";

import { useUiText } from "@/i18n/use-ui-text";
import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  BookOpen,
  Search,
  FileText,
  Check,
  Save,
  Upload,
  ArrowUp,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  ChevronRight,
  Bold,
  Italic,
  Underline,
  Quote,
  CheckCheck,
  Loader2,
} from "lucide-react";
import {
  formatInTextCitation,
  formatBibliographyEntry,
  type CitationStyle,
} from "../../../../../shared/citation-formatters";

const motionQuery = "(prefers-reduced-motion: reduce)";
const subscribeMotion = (notify: () => void) => {
  const media = window.matchMedia(motionQuery);
  media.addEventListener("change", notify);
  return () => media.removeEventListener("change", notify);
};
const reducedSnapshot = () => window.matchMedia(motionQuery).matches;
const subscribeVisibility = (notify: () => void) => {
  document.addEventListener("visibilitychange", notify);
  return () => document.removeEventListener("visibilitychange", notify);
};
type Move = (step: number, play?: boolean) => void;
function DemoFrame({
  name,
  steps,
  children,
}: {
  name: string;
  steps: readonly string[];
  children: (step: number, move: Move) => ReactNode;
}) {
  const ui = useUiText();

  const ref = useRef<HTMLDivElement>(null);
  const [step, setStep] = useState(0),
    [playing, setPlaying] = useState(true),
    [visible, setVisible] = useState(false);
  const reduced = useSyncExternalStore(
    subscribeMotion,
    reducedSnapshot,
    () => true,
  );
  const foreground = useSyncExternalStore(
    subscribeVisibility,
    () => !document.hidden,
    () => true,
  );
  useEffect(() => {
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { threshold: 0.3 },
    );
    if (ref.current) observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const running =
    playing && visible && foreground && !reduced && step < steps.length - 1;
  useEffect(() => {
    if (!running) return;
    const timer = setTimeout(() => setStep((value) => value + 1), 1900);
    return () => clearTimeout(timer);
  }, [running, step]);
  const move: Move = (next, play = false) => {
    setPlaying(play);
    setStep(next);
  };
  const finished = step === steps.length - 1;
  return (
    <div
      ref={ref}
      className="sv-demo"
      data-demo={name}
      data-step={step}
      data-running={running}
    >
      <div className="sv-demo-top">
        <span>
          <span className="sv-demo-dot" />
          {ui(name)}
        </span>
        <span>{ui("Product demo")}</span>
      </div>
      <div className="sv-demo-screen">{children(step, move)}</div>
      <div className="sv-demo-controls">
        <span className="sv-demo-stage">
          <span className="sv-demo-progress" aria-hidden>
            {steps.map((_, i) => (
              <i key={i} className={i <= step ? "complete" : ""} />
            ))}
          </span>
          <span>{ui(steps[step])}</span>
        </span>
        <div>
          <button
            type="button"
            aria-label={`${ui(finished ? "Replay" : playing && !reduced ? "Pause" : "Play")} ${ui(name)} ${ui("demo")}`}
            onClick={() =>
              finished ? move(0, true) : setPlaying((value) => !value)
            }
            disabled={reduced && !finished}
          >
            {finished ? (
              <RotateCcw size={13} />
            ) : playing && !reduced ? (
              <Pause size={13} />
            ) : (
              <Play size={13} />
            )}
            <span>
              {finished
                ? ui("Replay")
                : playing && !reduced
                  ? ui("Pause")
                  : ui("Play")}
            </span>
          </button>
          <button
            type="button"
            disabled={finished}
            aria-label={`${ui("Next step in")} ${ui(name)} ${ui("demo")}`}
            onClick={() => move(step + 1)}
          >
            {ui("Next ")}
            <ChevronRight size={13} />
          </button>
        </div>
      </div>
    </div>
  );
}
const papers = [
  {
    title: "Attention Is All You Need",
    authors: "Vaswani et al.",
    year: 2017,
    url: "https://arxiv.org/abs/1706.03762",
    source: "arXiv",
  },
  {
    title:
      "BERT: Pre-training of Deep Bidirectional Transformers for Language Understanding",
    authors: "Devlin et al.",
    year: 2018,
    url: "https://arxiv.org/abs/1810.04805",
    source: "arXiv",
  },
  {
    title: "Language Models are Few-Shot Learners",
    authors: "Brown et al.",
    year: 2020,
    url: "https://arxiv.org/abs/2005.14165",
    source: "arXiv",
  },
];
function ResearchDemo() {
  const ui = useUiText();

  const [saved, setSaved] = useState(0);
  return (
    <DemoFrame
      name="Paper search"
      steps={[
        "Enter your topic",
        "Search academic sources",
        "Review the papers",
        "Save to your library",
      ]}
    >
      {(step, move) => (
        <div className="sv-search-demo">
          <div className="sv-search-title">
            <Search size={16} />
            <strong>{ui("Sources + files")}</strong>
            <span>{ui("Research")}</span>
          </div>
          <div className="sv-demo-search">
            <Search size={15} />
            <span className={step >= 1 ? "sv-demo-typed" : ""}>
              {step >= 1
                ? ui("Large language models")
                : ui("Search academic papers…")}
            </span>
            <button type="button" onClick={() => move(1, true)}>
              {step === 1 ? (
                <Loader2 size={14} className="sv-demo-spinner" />
              ) : (
                "Search"
              )}
            </button>
          </div>
          <div className="sv-demo-providers">
            {ui("Crossref ")}
            <span />
            {ui(" OpenAlex ")}
            <span />
            {ui(" arXiv ")}
            <span />
            {ui(" Semantic Scholar")}
          </div>
          <div className="sv-search-results">
            {step < 2 ? (
              <div className="sv-demo-empty">
                {step === 1 ? (
                  <>
                    <Loader2 size={23} className="sv-demo-spinner" />
                    <p>{ui("Searching academic sources…")}</p>
                  </>
                ) : (
                  <>
                    <BookOpen size={25} />
                    <p>{ui("A topic is all you need to start.")}</p>
                    <small>
                      {ui("This preview uses three real, linked papers.")}
                    </small>
                  </>
                )}
              </div>
            ) : (
              papers.map((paper, index) => (
                <article
                  className="sv-result"
                  key={paper.title}
                  style={{ animationDelay: `${index * 90}ms` }}
                >
                  <div>
                    <span>
                      {paper.source} · {paper.year}
                    </span>
                    <a href={paper.url} target="_blank" rel="noreferrer">
                      {ui(paper.title)}
                    </a>
                    <p>{paper.authors}</p>
                  </div>
                  <button
                    type="button"
                    aria-label={
                      index === saved && step === 3
                        ? ui("Paper saved")
                        : `${ui("Save")} ${paper.title}`
                    }
                    disabled={index === saved && step === 3}
                    onClick={() => {
                      setSaved(index);
                      move(3);
                    }}
                  >
                    {index === saved && step === 3 ? (
                      <Check size={14} />
                    ) : (
                      <Save size={14} />
                    )}
                    <span>
                      {index === saved && step === 3 ? ui("Saved") : ui("Save")}
                    </span>
                  </button>
                </article>
              ))
            )}
          </div>
          <div className="sv-demo-library">
            <BookOpen size={13} />
            <span>{ui("Saved sources")}</span>
            <strong>{step === 3 ? ui("1 paper") : ui("Your library")}</strong>
          </div>
        </div>
      )}
    </DemoFrame>
  );
}

const attention = {
  title: "Attention Is All You Need",
  authors: [
    "Ashish Vaswani",
    "Noam Shazeer",
    "Niki Parmar",
    "Jakob Uszkoreit",
    "Llion Jones",
    "Aidan N. Gomez",
    "Lukasz Kaiser",
    "Illia Polosukhin",
  ],
  year: 2017,
  url: "https://arxiv.org/abs/1706.03762",
};
function WritingDemo() {
  const ui = useUiText();

  const [style, setStyle] = useState<CitationStyle>("apa");
  const citation =
    style === "ieee" ? "[1]" : formatInTextCitation(attention, style);
  return (
    <DemoFrame
      name="Writing and citations"
      steps={[
        "Check a paragraph",
        "Review the suggestion",
        "Apply your correction",
        "Insert a citation",
      ]}
    >
      {(step, move) => (
        <div className="sv-editor-demo">
          <div className="sv-mini-toolbar">
            <span>
              <FileText size={13} />
              {ui("Literature review")}
            </span>
            <div>
              <Bold size={13} />
              <Italic size={13} />
              <Underline size={13} />
              <Quote size={13} />
            </div>
          </div>
          <div className="sv-editor-split">
            <div className="sv-demo-document">
              <h4>{ui("Literature review")}</h4>
              <p>
                {ui("The Transformer")}{" "}
                <mark className={step >= 2 ? "sv-corrected" : "sv-error-word"}>
                  {step >= 2 ? ui("uses") : ui("use")}
                </mark>{" "}
                {ui("attention to process sequences.")}
                {step === 3 && (
                  <span className="sv-inline-citation"> {citation}</span>
                )}
              </p>
              <p className="sv-demo-reference-context">
                {ui(
                  "This paper will explore how attention-based models support language tasks.",
                )}
              </p>
              {step === 3 && (
                <div className="sv-demo-bibliography">
                  <strong>{ui("References")}</strong>
                  <p>
                    {formatBibliographyEntry(attention, style).replaceAll(
                      "*",
                      "",
                    )}
                  </p>
                </div>
              )}
            </div>
            <aside className="sv-demo-sidepanel">
              <div className="sv-demo-panel-heading">
                <CheckCheck size={14} />
                {ui("Grammar")}
              </div>
              {step === 0 ? (
                <div className="sv-demo-panel-content">
                  <p>{ui("Check your paragraph for grammar and clarity.")}</p>
                  <button
                    type="button"
                    className="sv-demo-action"
                    onClick={() => move(1, true)}
                  >
                    {ui("Check grammar")}
                  </button>
                </div>
              ) : step === 1 ? (
                <div className="sv-demo-panel-content sv-panel-enter">
                  <strong>{ui("Subject–verb agreement")}</strong>
                  <p>{ui("A singular subject needs “uses”.")}</p>
                  <del>{ui("The Transformer use")}</del>
                  <ins>{ui("The Transformer uses")}</ins>
                  <button
                    type="button"
                    className="sv-demo-action"
                    onClick={() => move(2)}
                  >
                    {ui("Apply ")}
                    <Check size={13} />
                  </button>
                </div>
              ) : (
                <div className="sv-demo-panel-content sv-panel-enter">
                  <p className="sv-demo-success">
                    <Check size={14} />
                    {ui("Correction applied")}
                  </p>
                  <label htmlFor="demo-citation-style">
                    {ui("Citation style")}
                  </label>
                  <select
                    id="demo-citation-style"
                    value={style}
                    onChange={(event) =>
                      setStyle(event.target.value as CitationStyle)
                    }
                  >
                    {["apa", "mla", "chicago", "ieee"].map((item) => (
                      <option key={item} value={item}>
                        {item === "chicago"
                          ? ui("Chicago")
                          : item.toUpperCase()}
                      </option>
                    ))}
                  </select>
                  <p className="sv-demo-cite-title">
                    {ui("Attention Is All You Need")}
                  </p>
                  <button
                    type="button"
                    className="sv-demo-action"
                    onClick={() => move(3)}
                  >
                    {step === 3
                      ? ui("Citation inserted")
                      : ui("Insert citation")}
                    {step === 3 ? <Check size={13} /> : <Quote size={13} />}
                  </button>
                </div>
              )}
            </aside>
          </div>
        </div>
      )}
    </DemoFrame>
  );
}
function LibraryDemo() {
  const ui = useUiText();

  return (
    <DemoFrame
      name="Reports and AI"
      steps={[
        "Upload a report",
        "Extract readable text",
        "Save as a source",
        "Ask about your sources",
      ]}
    >
      {(step, move) => (
        <div className="sv-library-demo">
          <div className="sv-mini-toolbar">
            <span>
              <BookOpen size={14} />
              {ui("Research library")}
            </span>
            <span>{ui("Sample report")}</span>
          </div>
          <div className="sv-library-split">
            <div className="sv-upload-panel">
              {step < 2 ? (
                <div className="sv-demo-upload">
                  <Upload size={26} />
                  <strong>{ui("Research-report.pdf")}</strong>
                  <p>{ui("A text-based PDF or DOCX report")}</p>
                  <button
                    type="button"
                    className="sv-demo-action"
                    onClick={() => move(1, true)}
                  >
                    {step === 1 ? (
                      <>
                        <Loader2 size={13} className="sv-demo-spinner" />
                        {ui("Extracting text…")}
                      </>
                    ) : (
                      "Upload report"
                    )}
                  </button>
                </div>
              ) : (
                <div className="sv-saved-report sv-panel-enter">
                  <span className="sv-demo-file-label">
                    <FileText size={15} />
                    {ui("PDF · Processed")}
                  </span>
                  <h4>{ui("Research report")}</h4>
                  <p>
                    {ui(
                      "Participants were selected through purposive sampling. Teachers took part in semi-structured interviews.",
                    )}
                  </p>
                  <span className="sv-demo-success">
                    <Check size={13} />
                    {ui("Saved to your source library")}
                  </span>
                </div>
              )}
            </div>
            <aside className="sv-demo-sidepanel">
              <div className="sv-demo-panel-heading">
                <MessageSquare size={14} />
                {ui("AI assistant")}
              </div>
              <div className="sv-demo-panel-content">
                {step >= 2 ? (
                  <>
                    <p className="sv-chat-question">
                      {ui("How were participants selected?")}
                    </p>
                    {step === 3 ? (
                      <div className="sv-chat-answer sv-panel-enter">
                        <p>
                          {ui(
                            "The sample report describes purposive sampling and semi-structured interviews with teachers.",
                          )}
                        </p>
                        <span>
                          <BookOpen size={12} />
                          {ui("Research report")}
                        </span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        className="sv-demo-action"
                        onClick={() => move(3)}
                      >
                        {ui("Ask about this source ")}
                        <ArrowUp size={13} />
                      </button>
                    )}
                  </>
                ) : (
                  <p>
                    {ui(
                      "Your saved sources can provide context for AI assistance.",
                    )}
                  </p>
                )}
              </div>
            </aside>
          </div>
        </div>
      )}
    </DemoFrame>
  );
}
function ReviewDemo() {
  const ui = useUiText();

  return (
    <DemoFrame
      name="Comments and review"
      steps={[
        "Share a draft",
        "Leave a comment",
        "Discuss the revision",
        "Resolve the thread",
      ]}
    >
      {(step, move) => (
        <div className="sv-review-demo">
          <div className="sv-mini-toolbar">
            <span>
              <FileText size={14} />
              {ui("Research proposal")}
            </span>
            <span>
              <MessageSquare size={13} />
              {ui("Comments")}
            </span>
          </div>
          <div className="sv-editor-split">
            <div className="sv-demo-document">
              <h4>{ui("Methodology")}</h4>
              <p>
                <mark className={step >= 1 ? "sv-review-highlight" : ""}>
                  {step >= 2
                    ? ui(
                        "Teachers were selected through purposive sampling, based on their experience in rural schools.",
                      )
                    : ui("Teachers were selected to take part in the study.")}
                </mark>
              </p>
              <p className="sv-demo-reference-context">
                {ui(
                  "Semi-structured interviews will explore the barriers students face.",
                )}
              </p>
              <span className="sv-demo-shared">
                <Check size={12} />
                {ui("Shared with your reviewer")}
              </span>
            </div>
            <aside className="sv-demo-sidepanel">
              <div className="sv-demo-panel-heading">
                <MessageSquare size={14} />
                {ui("Document comments")}
              </div>
              <div className="sv-demo-panel-content">
                {step === 0 ? (
                  <>
                    <p>
                      {ui(
                        "Discuss a selected passage with your collaborators.",
                      )}
                    </p>
                    <button
                      type="button"
                      className="sv-demo-action"
                      onClick={() => move(1, true)}
                    >
                      {ui("Add a comment")}
                    </button>
                  </>
                ) : (
                  <div className="sv-demo-thread sv-panel-enter">
                    <div>
                      <span className="sv-demo-avatar">R</span>
                      <strong>{ui("Reviewer")}</strong>
                    </div>
                    <p>
                      {ui("Please explain how participants were selected.")}
                    </p>
                    {step >= 2 && (
                      <div className="sv-demo-reply">
                        <strong>{ui("You")}</strong>
                        <p>
                          {ui(
                            "I’ve clarified the sampling method in the paragraph.",
                          )}
                        </p>
                      </div>
                    )}
                    {step === 3 ? (
                      <span className="sv-demo-success">
                        <CheckCheck size={14} />
                        {ui("Resolved")}
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="sv-demo-action"
                        onClick={() => move(step + 1)}
                      >
                        {step === 1
                          ? ui("Show revision")
                          : ui("Resolve thread")}
                        <Check size={13} />
                      </button>
                    )}
                  </div>
                )}
              </div>
            </aside>
          </div>
        </div>
      )}
    </DemoFrame>
  );
}
const features = [
  {
    id: "search-papers",
    title: "Find the papers your research needs.",
    body: "Search Crossref, OpenAlex, arXiv, and Semantic Scholar. Review a result, then save it to your workspace’s source library.",
    detail: "Search by topic. Keep the sources you want to use.",
    demo: ResearchDemo,
  },
  {
    id: "writing-citations",
    title: "A clearer sentence. A source to support it.",
    body: "Check grammar, review a suggestion, and apply the change yourself. Insert citations from saved sources in APA, MLA, Chicago, or IEEE.",
    detail: "You choose which suggestions make it into your draft.",
    demo: WritingDemo,
  },
  {
    id: "research-reports",
    title: "Bring your own research into the conversation.",
    body: "Upload text-based PDF and DOCX reports. SomVerba extracts readable text into your source library so your saved research can inform AI assistance.",
    detail: "Ask about your sources, and check the original material.",
    demo: LibraryDemo,
  },
  {
    id: "document-review",
    title: "Work through feedback together.",
    body: "Share a document, comment on a passage, and discuss the revision with your supervisor or team. Resolve the thread when it’s addressed.",
    detail: "Shared editing, comment threads, and version history.",
    demo: ReviewDemo,
  },
];
export function ProductDemos() {
  const ui = useUiText();

  return (
    <section
      id="how-it-works"
      className="sv-product-demos"
      aria-labelledby="product-demos-title"
    >
      <div className="sv-section-heading">
        <h2 id="product-demos-title">
          {ui("See how your work comes together.")}
        </h2>
        <p>{ui("Four short demonstrations of the tools inside SomVerba.")}</p>
        <span className="sv-demo-disclosure">
          {ui(
            "Illustrative examples. No live searches or AI credits are used.",
          )}
        </span>
      </div>
      {features.map(({ id, title, body, detail, demo: Demo }, index) => (
        <article
          key={id}
          id={id}
          className={`sv-feature-row ${index % 2 ? "sv-feature-reverse" : ""}`}
        >
          <div className="sv-feature-copy">
            <h3>{ui(title)}</h3>
            <p>{ui(body)}</p>
            <span>{ui(detail)}</span>
          </div>
          <Demo />
        </article>
      ))}
    </section>
  );
}
