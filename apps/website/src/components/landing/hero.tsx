"use client";

import {useUiText} from "@/i18n/use-ui-text";
import {useLocale} from 'next-intl';
import {localePath, type Locale} from '@/i18n/paths';
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  FileText,
  PenLine,
  Search,
} from "lucide-react";
import { readLandingDraft, saveLandingDraft } from "@/lib/landing-draft";

const tasks = [
  {
    name: "Write",
    icon: PenLine,
    placeholder: "I want to write a research proposal about…",
    example:
      "Help me write a research proposal about access to education in Somalia.",
  },
  {
    name: "Research",
    icon: Search,
    placeholder: "Help me explore a research topic or question…",
    example:
      "Help me turn access to education into a focused research question.",
  },
  {
    name: "Improve",
    icon: FileText,
    placeholder: "Paste a paragraph you would like to improve…",
    example:
      "Improve this sentence for an academic paper: This study looks at why students leave school.",
  },
];
const subscribeToDraft = () => () => {};

export function LandingHero() {
  const ui = useUiText();
  const locale=useLocale() as Locale;

  const stored = useSyncExternalStore(
    subscribeToDraft,
    readLandingDraft,
    () => null,
  );
  const [edited, setDraft] = useState<string | null>(null);
  const draft = edited ?? stored ?? "";
  const [task, setTask] = useState(0);
  const [error, setError] = useState("");
  const [leaving, setLeaving] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  function submit(event: FormEvent) {
    if (!draft.trim() || leaving || stored === null) {
      event.preventDefault();
      return;
    }
    if (!saveLandingDraft(draft)) {
      event.preventDefault();
      setError(
        "We couldn’t save your text. Allow site storage in your browser, then try again.",
      );
      return;
    }
    setLeaving(true);
  }
  return (
    <section className="sv-hero" aria-labelledby="landing-title">
      <h1 id="landing-title">
        {ui("Research and writing,")}<br />
        <em>{ui("with a little help.")}</em>
      </h1>
      <p className="sv-hero-description">
        {ui("Your AI assistant for proposals, papers, and theses.")}<br className="sv-desktop-break" />{ui(" Start with an idea. We’ll help you find the words.")}</p>
      <form
        className="sv-composer"
        action={localePath('/auth/sign-in',locale)}
        method="get"
        onSubmit={submit}
        aria-label={ui("Start writing with SomVerba")}
      >
        <input
          type="hidden"
          name="redirect"
          value={localePath('/dashboard/ai-assistant?from=landing',locale)}
        />
        <div
          className="sv-task-switch"
          role="group"
          aria-label={ui("What would you like help with?")}
        >
          {tasks.map(({ name, icon: Icon }, index) => (
            <button
              key={name}
              type="button"
              aria-pressed={task === index}
              onClick={() => {
                setTask(index);
                input.current?.focus();
              }}
            >
              <Icon size={16} aria-hidden />
              {ui(name)}
            </button>
          ))}
        </div>
        <label className="sr-only" htmlFor="research-prompt">
          {ui("What would you like help with?")}</label>
        <textarea
          ref={input}
          id="research-prompt"
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            setError("");
          }}
          placeholder={ui(tasks[task].placeholder)}
          rows={3}
          maxLength={4000}
          disabled={leaving || stored === null}
        />
        <div className="sv-composer-bottom">
          <span>{ui("Make a start. It doesn’t need to be perfect.")}</span>
          <button
            className="sv-primary"
            type="submit"
            disabled={!draft.trim() || leaving || stored === null}
          >
            {leaving ? ui("Opening sign in…") : ui("Continue")}
            <ArrowRight size={17} aria-hidden />
          </button>
        </div>
        {error && (
          <p className="sv-form-error" role="alert">
            {ui(error)}
          </p>
        )}
      </form>
      <div className="sv-composer-help">
        <button
          type="button"
          onClick={() => {
            setDraft(ui(tasks[task].example));
            input.current?.focus();
          }}
        >
          {ui("Try an example ")}<ArrowUpRight size={13} aria-hidden />
        </button>
        <span>{ui("Sign in to continue. A paid plan is required.")}</span>
      </div>
      <p className="sv-hero-note">{ui("Your ideas. Your voice. Your work.")}</p>
    </section>
  );
}
