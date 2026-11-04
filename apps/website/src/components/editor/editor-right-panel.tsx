"use client";

import {confirmAction} from "@/lib/app-dialogs";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/editor-api";
import type { Id } from "@/lib/postgres/ids";
import { useAction, useMutation, useQuery } from "@/lib/postgres/editor-api";
import type { EditorRightTab } from "@/stores/ui";
import {
  AlertTriangle,
  ArrowRight,
  BadgeCheck,
  BarChart3,
  BookMarked,
  BookOpen,
  BookOpenText,
  Briefcase,
  Check,
  Clock,
  Feather,
  FileText,
  FlagTriangleRight,
  Gauge,
  GraduationCap,
  History,
  Leaf,
  ListTree,
  Loader2,
  Lock,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Save,
  ScanSearch,
  ScanText,
  Search,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Type,
  UserRound,
  Wand2,
  X,
} from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  MentionInput,
  renderCommentBody,
} from "@/components/dashboard/mention-input";
import { checkPlanGate } from "@/lib/plan-gate";
import { cn, errorMessage } from "@/lib/utils";
import { toast } from "sonner";

export type GrammarCategory =
  | "grammar"
  | "spelling"
  | "clarity"
  | "style"
  | "other";

export type GrammarIssue = {
  original: string;
  suggestion: string;
  explanation: string;
  category: GrammarCategory;
};

export type RewriteIntent =
  | "improve"
  | "rewrite"
  | "fix"
  | "shorten"
  | "expand"
  | "tone"
  | "ask"
  | "continue"
  | "outline"
  | "humanize"
  | "simplify"
  | "formalize"
  | "professional"
  | "creative"
  | "introduction"
  | "conclusion"
  | "title"
  | "abstract";

export type ActiveSuggestion = {
  intent: RewriteIntent;
  original: string;
  rewritten: string;
  from: number;
  to: number;
  /** Set once the stream is done; feedback is keyed on it. */
  requestId?: string;
};

// Single source of truth lives in stores/ui.ts so the persisted
// Zustand slice and the panel props can't drift apart.
export type { EditorRightTab } from "@/stores/ui";

export const HISTORY_BADGE_CAP = 50;

export type VersionSummary = {
  _id: Id<"versions">;
  _creationTime: number;
  documentId: Id<"documents">;
  title: string;
  source: "auto" | "manual" | "restore-checkpoint";
  label?: string;
};

type Props = {
  activeTab: EditorRightTab;
  onTabChange: (t: EditorRightTab) => void;
  onClose: () => void;

  // Grammar tab
  grammarLoading: boolean;
  grammarIssues: GrammarIssue[] | null;
  grammarError: string | null;
  onApplyIssue: (issue: GrammarIssue) => void;
  onDismissIssue: (issue: GrammarIssue) => void;

  // AI tab
  hasSelection: boolean;
  aiLoading: RewriteIntent | null;
  allowedIntents: string[] | null;
  planName: string | null;
  onRunAi: (intent: RewriteIntent, hint?: string) => void;
  activeSuggestion: ActiveSuggestion | null;
  onAcceptSuggestion: () => void;
  onRejectSuggestion: () => void;
  onRateSuggestion: (rating: "up" | "down") => void;

  // History tab
  versions: VersionSummary[] | undefined;
  onSaveVersion: (label?: string) => void;
  onRestoreVersion: (versionId: Id<"versions">) => void;
  onPreviewVersion: (versionId: Id<"versions">) => void;
  previewingVersionId: Id<"versions"> | null;
  previewContent: { title: string; html: string; text: string } | null;
  previewMode: "formatted" | "diff";
  onSetPreviewMode: (mode: "formatted" | "diff") => void;
  diffChunks:
    | { added?: boolean; removed?: boolean; value: string }[]
    | null;
  savingVersion: boolean;
  restoringVersionId: Id<"versions"> | null;

  // Stats tab
  documentText: string;
  grammarIssueCount: number;

  // Outline tab
  outlineEntries: OutlineEntry[];
  onJumpToHeading: (pos: number) => void;

  // Insights tab
  wordCountGoal: number | null;
  onSetWordCountGoal: (goal: number | null) => void;

  // Comments tab
  documentId: Id<"documents">;
  /**
   * Set of comment thread ids currently anchored in the live doc.
   * Threads whose id isn't in this set are rendered with a
   * "detached" indicator so users can see when the underlying text
   * has been deleted.
   */
  liveCommentThreadIds: ReadonlySet<string>;
  liveClaimIds: ReadonlySet<string>;
  onMarkClaim: () => void;
  onMarkClaimText: (text: string) => void;
  claimScanText: () => string;
  onRemoveClaim: (claimId: Id<"claims">) => void;
  onSelectText: (text: string) => void;

  // References tab
  workspaceId: Id<"workspaces"> | null;
  citationStyle: "apa" | "mla" | "ieee" | "chicago";
  /** `forSentence`: cite the sentence at the cursor, not the cursor spot. */
  onInsertCitation: (inText: string, forSentence?: boolean) => void;
  /** The selection, else the sentence at the cursor — what "Suggest" cites. */
  citeText: () => string;

  // Review tab
  // (uses documentText already passed for Stats)
};

export type OutlineEntry = {
  /** ProseMirror position of the heading node, for scroll-into-view. */
  pos: number;
  /** Heading level, clamped 1–6 for indent depth. */
  level: number;
  /** Plain-text label. Empty headings render with a placeholder. */
  text: string;
};

const AI_ACTIONS: {
  intent: Exclude<RewriteIntent, "ask" | "tone">;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string }>;
  requiresSelection: boolean;
}[] = [
  {
    intent: "improve",
    label: "Improve",
    hint: "Sharper phrasing, same meaning",
    icon: Sparkles,
    requiresSelection: true,
  },
  {
    intent: "fix",
    label: "Fix",
    hint: "Grammar, spelling, punctuation only",
    icon: Check,
    requiresSelection: true,
  },
  {
    intent: "rewrite",
    label: "Rewrite",
    hint: "Fresh phrasing, same length",
    icon: RefreshCw,
    requiresSelection: true,
  },
  {
    intent: "shorten",
    label: "Shorten",
    hint: "Trim to 30–50% shorter",
    icon: Wand2,
    requiresSelection: true,
  },
  {
    intent: "expand",
    label: "Expand",
    hint: "Add supporting substance",
    icon: RefreshCw,
    requiresSelection: true,
  },
  {
    intent: "continue",
    label: "Continue",
    hint: "Write more from the cursor",
    icon: Sparkles,
    requiresSelection: false,
  },
  {
    intent: "outline",
    label: "Outline → prose",
    hint: "Turn selected outline into paragraphs",
    icon: Wand2,
    requiresSelection: true,
  },
  {
    intent: "humanize",
    label: "Humanize",
    hint: "Rewrite so it sounds like a real person",
    icon: UserRound,
    requiresSelection: true,
  },
  {
    intent: "simplify",
    label: "Simplify",
    hint: "Plain-English rewrite for a general reader",
    icon: Leaf,
    requiresSelection: true,
  },
  {
    intent: "formalize",
    label: "Formalize",
    hint: "Lift to a professional / academic register",
    icon: GraduationCap,
    requiresSelection: true,
  },
  {
    intent: "professional",
    label: "Professional",
    hint: "Polished business-appropriate rewrite",
    icon: Briefcase,
    requiresSelection: true,
  },
  {
    intent: "creative",
    label: "Creative",
    hint: "Vivid, more evocative phrasing",
    icon: Feather,
    requiresSelection: true,
  },
  // Generation intents run on the whole document, not a selection.
  {
    intent: "introduction",
    label: "Write intro",
    hint: "Draft an opening based on the document",
    icon: BookOpenText,
    requiresSelection: false,
  },
  {
    intent: "conclusion",
    label: "Write conclusion",
    hint: "Close the document with a synthesis",
    icon: FlagTriangleRight,
    requiresSelection: false,
  },
  {
    intent: "title",
    label: "Suggest title",
    hint: "Propose a concise document title",
    icon: Type,
    requiresSelection: false,
  },
  {
    intent: "abstract",
    label: "Generate abstract",
    hint: "150–250 word academic abstract",
    icon: FileText,
    requiresSelection: false,
  },
];

export function EditorRightPanel(props: Props) {
  const ui = useUiText();

  const {
    activeTab,
    onTabChange,
    onClose,
    grammarLoading,
    grammarIssues,
    grammarError,
    onApplyIssue,
    onDismissIssue,
    hasSelection,
    aiLoading,
    allowedIntents,
    planName,
    onRunAi,
    activeSuggestion,
    onAcceptSuggestion,
    onRejectSuggestion,
    onRateSuggestion,
    versions,
    onSaveVersion,
    onRestoreVersion,
    onPreviewVersion,
    previewingVersionId,
    previewContent,
    previewMode,
    onSetPreviewMode,
    diffChunks,
    savingVersion,
    restoringVersionId,
    documentText,
    grammarIssueCount,
    outlineEntries,
    onJumpToHeading,
    wordCountGoal,
    onSetWordCountGoal,
    documentId,
    liveCommentThreadIds,
    liveClaimIds,
    onMarkClaim,
    onMarkClaimText,
    claimScanText,
    onSelectText,
    onRemoveClaim,
    workspaceId,
    citationStyle,
    onInsertCitation,
    citeText,
  } = props;

  const grammarCount = grammarIssues?.length ?? 0;
  const tabs: {
    id: EditorRightTab;
    icon: React.ComponentType<{ className?: string }>;
    label: string;
    badge?: number | string | null;
  }[] = [
    {
      id: "grammar",
      icon: BookOpen,
      label: "Grammar",
      badge: grammarLoading ? "…" : grammarCount || null,
    },
    { id: "ai", icon: Sparkles, label: "AI" },
    {
      id: "history",
      icon: History,
      label: "History",
      badge:
        versions === undefined
          ? null
          : versions.length >= HISTORY_BADGE_CAP
            ? `${HISTORY_BADGE_CAP}+`
            : versions.length || null,
    },
    { id: "stats", icon: BarChart3, label: "Stats" },
    {
      id: "outline",
      icon: ListTree,
      label: "Outline",
      badge: outlineEntries.length || null,
    },
    { id: "insights", icon: Gauge, label: "Insights" },
    { id: "comments", icon: MessageSquare, label: "Comments" },
    { id: "claims", icon: BadgeCheck, label: "Claims" },
    { id: "ai-check", icon: ScanText, label: "AI check" },
    { id: "references", icon: BookMarked, label: "References" },
    { id: "research", icon: Search, label: "Research" },
    { id: "review", icon: ScanSearch, label: "Review" },
  ];
  const activeLabel = tabs.find((t) => t.id === activeTab)?.label ?? "";

  return (
    <aside className="flex h-full overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
          <h2 className="truncate text-sm font-semibold">{activeLabel}</h2>
          <Button
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label={ui("Hide suggestions panel")}
            className="shrink-0"
          >
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex-1 overflow-y-auto">
          {activeTab === "grammar" && (
            <GrammarTab
              loading={grammarLoading}
              issues={grammarIssues}
              error={grammarError}
              onApply={onApplyIssue}
              onDismiss={onDismissIssue}
            />
          )}
          {activeTab === "ai" && (
            <AiTab
              hasSelection={hasSelection}
              loading={aiLoading}
              allowedIntents={allowedIntents}
              planName={planName}
              onRun={onRunAi}
              active={activeSuggestion}
              onAccept={onAcceptSuggestion}
              onReject={onRejectSuggestion}
              onRate={onRateSuggestion}
            />
          )}
          {activeTab === "history" && (
            <HistoryTab
              versions={versions}
              onSave={onSaveVersion}
              onRestore={onRestoreVersion}
              onPreview={onPreviewVersion}
              previewingId={previewingVersionId}
              preview={previewContent}
              previewMode={previewMode}
              onSetPreviewMode={onSetPreviewMode}
              diffChunks={diffChunks}
              saving={savingVersion}
              restoringId={restoringVersionId}
            />
          )}
          {activeTab === "stats" && (
            <StatsTab text={documentText} grammarIssueCount={grammarIssueCount} />
          )}
          {activeTab === "outline" && (
            <OutlineTab entries={outlineEntries} onJump={onJumpToHeading} />
          )}
          {activeTab === "insights" && (
            <InsightsTab
              text={documentText}
              wordCountGoal={wordCountGoal}
              onSetWordCountGoal={onSetWordCountGoal}
            />
          )}
          {activeTab === "comments" && (
            <CommentsTab
              documentId={documentId}
              liveThreadIds={liveCommentThreadIds}
              workspaceId={workspaceId}
            />
          )}
          {activeTab === "references" && (
            <ReferencesTab
              documentId={documentId}
              workspaceId={workspaceId}
              style={citationStyle}
              onInsert={onInsertCitation}
              citeText={citeText}
            />
          )}
          {activeTab === "claims" && (
          <ClaimsTab
            documentId={documentId}
            liveIds={liveClaimIds}
            hasSelection={hasSelection}
            onMark={onMarkClaim}
            onMarkText={onMarkClaimText}
            scanText={claimScanText}
            onRemove={onRemoveClaim}
          />
        )}
        {activeTab === "ai-check" && (
          <AiCheckTab
            documentId={documentId}
            scanText={claimScanText}
            onSelect={onSelectText}
          />
        )}
        {activeTab === "research" && (
            <ResearchTab workspaceId={workspaceId} />
          )}
          {activeTab === "review" && <ReviewTab text={documentText} />}
        </div>
      </div>

      {/* Tool rail: every tool one click away, name on hover. */}
      <nav
        aria-label={ui("Editor tools")}
        className="flex w-12 shrink-0 flex-col items-center gap-1 overflow-y-auto border-l border-border py-2 [scrollbar-width:none]"
      >
        {tabs.map((t) => (
          <TabButton
            key={t.id}
            active={activeTab === t.id}
            onClick={() => onTabChange(t.id)}
            icon={t.icon}
            label={t.label}
            badge={t.badge}
          />
        ))}
      </nav>
    </aside>
  );
}

/**
 * Document statistics — words, characters, sentences, paragraphs,
 * plus derived reading + speaking time estimates. Purely client-side
 * so it re-computes instantly as the user types (parent passes the
 * live plain-text extract).
 *
 * Reading rate: 238 wpm (Brysbaert 2019 meta-analysis average).
 * Speaking rate: 130 wpm (comfortable presentation pace).
 */
function StatsTab({
  text,
  grammarIssueCount,
}: {
  text: string;
  grammarIssueCount: number;
}) {
  const ui = useUiText();

  const trimmed = text.trim();
  const wordCount =
    trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
  const charCount = text.length;
  const charCountNoSpaces = text.replace(/\s/g, "").length;
  const sentenceCount =
    trimmed.length === 0
      ? 0
      : trimmed.split(/[.!?]+(?:\s|$)/).filter(Boolean).length;
  const paragraphCount =
    trimmed.length === 0
      ? 0
      : text.split(/\n{2,}/).filter((p) => p.trim().length > 0).length;
  const readingMinutes = wordCount / 238;
  const speakingMinutes = wordCount / 130;

  const rows: { label: string; value: string }[] = [
    { label: "Words", value: wordCount.toLocaleString() },
    { label: "Characters", value: charCount.toLocaleString() },
    { label: "Characters (no spaces)", value: charCountNoSpaces.toLocaleString() },
    { label: "Sentences", value: sentenceCount.toLocaleString() },
    { label: "Paragraphs", value: paragraphCount.toLocaleString() },
    { label: "Reading time", value: formatDuration(readingMinutes) },
    { label: "Speaking time", value: formatDuration(speakingMinutes) },
    {
      label: "Grammar issues",
      value: grammarIssueCount.toLocaleString(),
    },
  ];

  return (
    <div className="grid gap-4 p-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {ui("Document insights")}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {ui("Live counts update as you type.")}</p>
      </div>
      <ul className="grid gap-2">
        {rows.map((r) => (
          <li
            key={r.label}
            className="flex items-center justify-between rounded-lg border border-border bg-background px-3 py-2"
          >
            <span className="text-xs text-muted-foreground">{r.label}</span>
            <span className="text-sm font-semibold tabular-nums text-foreground">
              {r.value}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Table-of-contents rail. Renders every heading in the document with
 * indent proportional to its level, and jumps the editor's viewport
 * to the heading's ProseMirror position on click. Live-updates via
 * the entries prop (parent drives it off `useEditorState`).
 */
const OutlineTab = memo(function OutlineTab({
  entries,
  onJump,
}: {
  entries: OutlineEntry[];
  onJump: (pos: number) => void;
}) {
  if (entries.length === 0) {
    return (
      <div className="grid gap-2 p-4 text-xs text-muted-foreground">
        <p className="font-semibold uppercase tracking-[0.14em]">Outline</p>
        <p className="italic">
          Add a heading (H1–H6) to generate an outline of your document.
        </p>
      </div>
    );
  }
  return (
    <div className="grid gap-1 p-3">
      <p className="px-2 pb-1 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
        Outline
      </p>
      {entries.map((entry, i) => (
        <button
          key={`${entry.pos}-${i}`}
          type="button"
          onClick={() => onJump(entry.pos)}
          className={cn(
            "flex w-full items-baseline gap-2 rounded-md px-2 py-1.5 text-left text-sm transition hover:bg-muted",
            entry.level === 1 && "font-semibold",
            entry.level === 2 && "font-medium",
          )}
          style={{ paddingLeft: `${0.5 + (entry.level - 1) * 0.75}rem` }}
          title={entry.text || "Empty heading"}
        >
          <span
            className={cn(
              "shrink-0 text-[10px] tabular-nums uppercase tracking-[0.14em] text-muted-foreground",
            )}
          >
            H{entry.level}
          </span>
          <span className="truncate">
            {entry.text || <em className="text-muted-foreground">Empty heading</em>}
          </span>
        </button>
      ))}
    </div>
  );
});

/**
 * Document Insights — readability + prose-quality heuristics. Cheap
 * to compute so we recalculate on every text mutation (parent
 * passes the memoized plain-text extract).
 *
 * Numbers are just heuristics: passive-voice detection is a
 * BE-VERB + past-participle regex, syllables come from a
 * vowel-cluster count. Good enough to catch "your intro is dense",
 * not a substitute for a real linguistic tool.
 */
const InsightsTab = memo(function InsightsTab({
  text,
  wordCountGoal,
  onSetWordCountGoal,
}: {
  text: string;
  wordCountGoal: number | null;
  onSetWordCountGoal: (goal: number | null) => void;
}) {
  const insights = useMemo(() => computeInsights(text), [text]);
  const [goalInput, setGoalInput] = useState(
    wordCountGoal === null ? "" : String(wordCountGoal),
  );
  const goalPct =
    wordCountGoal && wordCountGoal > 0
      ? Math.min(100, Math.round((insights.wordCount / wordCountGoal) * 100))
      : null;

  const rows: {
    label: string;
    value: string;
    hint?: string;
  }[] = [
    {
      label: "Reading ease (Flesch)",
      value: fmtFloat(insights.fleschEase),
      hint: fleschInterpretation(insights.fleschEase),
    },
    {
      label: "Grade level (FK)",
      value: fmtFloat(insights.fleschKincaid),
      hint: "US school grade",
    },
    {
      label: "Avg sentence length",
      value: `${fmtFloat(insights.avgSentenceLen)} words`,
    },
    {
      label: "Long sentences (≥30 w)",
      value: insights.longSentenceCount.toLocaleString(),
    },
    {
      label: "Passive-voice hits",
      value: insights.passiveCount.toLocaleString(),
      hint: "Heuristic — verify each match",
    },
  ];

  return (
    <div className="grid gap-4 p-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Readability
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          Heuristics only — treat as directional, not authoritative.
        </p>
      </div>
      <ul className="grid gap-2">
        {rows.map((r) => (
          <li
            key={r.label}
            className="rounded-lg border border-border bg-background px-3 py-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">{r.label}</span>
              <span className="text-sm font-semibold tabular-nums text-foreground">
                {r.value}
              </span>
            </div>
            {r.hint && (
              <p className="mt-0.5 text-[11px] italic text-muted-foreground">
                {r.hint}
              </p>
            )}
          </li>
        ))}
      </ul>

      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          Word-count goal
        </p>
        <div className="mt-2 flex items-center gap-2">
          <input
            type="number"
            inputMode="numeric"
            min={0}
            step={100}
            value={goalInput}
            onChange={(e) => setGoalInput(e.target.value)}
            placeholder="e.g. 3000"
            className="h-8 w-24 rounded-md border border-border bg-background px-2 text-sm tabular-nums outline-none focus:border-primary"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const n = Number.parseInt(goalInput, 10);
              if (Number.isFinite(n) && n > 0) onSetWordCountGoal(n);
              else onSetWordCountGoal(null);
            }}
          >
            Set
          </Button>
          {wordCountGoal !== null && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                onSetWordCountGoal(null);
                setGoalInput("");
              }}
            >
              Clear
            </Button>
          )}
        </div>
        {goalPct !== null && wordCountGoal !== null && (
          <div className="mt-3">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>{insights.wordCount.toLocaleString()} words</span>
              <span>
                {goalPct}% of {wordCountGoal.toLocaleString()}
              </span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full bg-primary transition-[width] duration-300"
                style={{ width: `${goalPct}%` }}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
});

type Insights = {
  wordCount: number;
  sentenceCount: number;
  syllableCount: number;
  fleschEase: number;
  fleschKincaid: number;
  avgSentenceLen: number;
  longSentenceCount: number;
  passiveCount: number;
};

function computeInsights(text: string): Insights {
  const trimmed = text.trim();
  const words = trimmed.length === 0 ? [] : trimmed.split(/\s+/);
  const sentences =
    trimmed.length === 0 ? [] : trimmed.split(/[.!?]+(?:\s|$)/).filter(Boolean);
  let syllableCount = 0;
  for (const w of words) syllableCount += countSyllables(w);
  const wordCount = words.length;
  const sentenceCount = sentences.length;
  const asl = sentenceCount > 0 ? wordCount / sentenceCount : 0;
  const asw = wordCount > 0 ? syllableCount / wordCount : 0;
  // Flesch reading ease: 206.835 − 1.015·ASL − 84.6·ASW
  const fleschEase =
    wordCount === 0 ? 0 : 206.835 - 1.015 * asl - 84.6 * asw;
  // Flesch-Kincaid grade level: 0.39·ASL + 11.8·ASW − 15.59
  const fleschKincaid =
    wordCount === 0 ? 0 : 0.39 * asl + 11.8 * asw - 15.59;
  const longSentenceCount = sentences.filter(
    (s) => s.trim().split(/\s+/).length >= 30,
  ).length;

  // Cheap passive-voice heuristic: "am/is/are/was/were/be/been/being"
  // followed within 3 words by a word ending in -ed / -en, minus the
  // usual false-positive stems. Not accurate; flags candidates.
  const passiveRx =
    /\b(am|is|are|was|were|be|been|being)\s+(\S+\s+){0,2}\S*(ed|en)\b/gi;
  const passiveCount = trimmed.match(passiveRx)?.length ?? 0;

  return {
    wordCount,
    sentenceCount,
    syllableCount,
    fleschEase,
    fleschKincaid,
    avgSentenceLen: asl,
    longSentenceCount,
    passiveCount,
  };
}

function countSyllables(raw: string): number {
  const word = raw.toLowerCase().replace(/[^a-z]/g, "");
  if (word.length === 0) return 0;
  if (word.length <= 3) return 1;
  const trimmed = word
    .replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "")
    .replace(/^y/, "");
  const groups = trimmed.match(/[aeiouy]{1,2}/g);
  return groups ? groups.length : 1;
}

function fmtFloat(n: number): string {
  if (!Number.isFinite(n)) return "—";
  return n.toFixed(1);
}

function fleschInterpretation(score: number): string {
  if (score >= 90) return "Very easy (5th grade)";
  if (score >= 80) return "Easy (6th grade)";
  if (score >= 70) return "Fairly easy (7th grade)";
  if (score >= 60) return "Standard (8th–9th)";
  if (score >= 50) return "Fairly difficult (10th–12th)";
  if (score >= 30) return "Difficult (college)";
  return "Very difficult (graduate)";
}

/**
 * Comments right-sidebar tab. Fetches all threads for the document
 * (reactive via useQuery), groups by resolved / open, and lets the
 * caller add a reply, resolve, reopen, or delete each thread.
 * Clicking a thread scrolls its first anchor into view via the
 * `data-thread-id` attribute rendered by the Comment mark.
 */
function CommentsTab({
  documentId,
  liveThreadIds,
  workspaceId,
}: {
  documentId: Id<"documents">;
  liveThreadIds: ReadonlySet<string>;
  workspaceId: Id<"workspaces"> | null;
}) {
  const ui = useUiText();

  const threads = useQuery(api.comments.listForDocument, { documentId });
  const members = useQuery(
    api.workspaces.listMembers,
    workspaceId ? { workspaceId } : "skip",
  );

  if (threads === undefined) {
    return (
      <div className="grid gap-2 p-4 text-xs text-muted-foreground">
        <p>{ui("Loading comments…")}</p>
      </div>
    );
  }
  if (threads.length === 0) {
    return (
      <div className="grid gap-2 p-4 text-xs text-muted-foreground">
        <p className="font-semibold uppercase tracking-[0.14em]">{ui("Comments")}</p>
        <p className="italic">
          {ui("Select some text and hit Review → Add comment to start a thread.")}</p>
      </div>
    );
  }

  const open = threads.filter((t) => t.resolvedAt === undefined);
  const resolved = threads.filter((t) => t.resolvedAt !== undefined);

  return (
    <div className="grid gap-4 p-3">
      {open.length > 0 && (
        <div>
          <p className="px-1 pb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {ui("Open (")}{open.length})
          </p>
          <ul className="grid gap-2">
            {open.map((t) => (
              <ThreadCard
                key={t._id}
                thread={t}
                members={members ?? null}
                detached={!liveThreadIds.has(t.threadId)}
                workspaceId={workspaceId}
              />
            ))}
          </ul>
        </div>
      )}
      {resolved.length > 0 && (
        <div>
          <p className="px-1 pb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {ui("Resolved (")}{resolved.length})
          </p>
          <ul className="grid gap-2 opacity-70">
            {resolved.map((t) => (
              <ThreadCard
                key={t._id}
                thread={t}
                members={members ?? null}
                detached={!liveThreadIds.has(t.threadId)}
                workspaceId={workspaceId}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

type Thread = {
  revision:number;
  _id: Id<"commentThreads">;
  threadId: string;
  createdAt: number;
  resolvedAt?: number;
  quote?: string;
  assignedTo?: Id<"users">;
  messages: Array<{ authorId: Id<"users">; body: string; createdAt: number }>;
};

type Member = {
  _id: Id<"workspaceMembers">;
  userId: Id<"users">;
  role: "viewer" | "editor" | "admin";
  email: string | null;
  name: string | null;
};

/**
 * Per-thread card. Owns its own reply-draft + optimistic assignee
 * state so typing into one thread's reply box (or picking an
 * assignee) doesn't force the sibling threads to re-render. Wrapped
 * in React.memo — props are stable (thread from useQuery, members
 * from useQuery, detached is a boolean).
 */
const ThreadCard = memo(function ThreadCard({
  thread: t,
  members,
  detached,
  workspaceId,
}: {
  thread: Thread;
  members: Member[] | null;
  detached: boolean;
  workspaceId: Id<"workspaces"> | null;
}) {
  const addReply = useMutation(api.comments.addReply);
  const resolve = useMutation(api.comments.resolveThread);
  const reopen = useMutation(api.comments.reopenThread);
  const remove = useMutation(api.comments.deleteThread);
  const assign = useMutation(api.comments.assignThread);

  const [replyDraft, setReplyDraft] = useState("");
  const [sendingReply,setSendingReply]=useState(false);
  const replyRequest=useRef<{body:string;id:string}|null>(null);
  const sendReply=async()=>{
    const body=replyDraft.trim();if(!body||sendingReply)return;
    if(replyRequest.current?.body!==body)replyRequest.current={body,id:crypto.randomUUID()};
    setSendingReply(true);
    try{await addReply({threadRowId:t._id,body,requestId:replyRequest.current.id});setReplyDraft(current=>current.trim()===body?'':current);replyRequest.current=null;}
    catch(error){toast.error(errorMessage(error,'Reply could not be saved. Your draft is preserved.'));}
    finally{setSendingReply(false);}
  };

  // Optimistic assignee override: reflects the user's picker choice
  // immediately while the mutation is in flight. Cleared in the
  // mutation's `.then/.catch` so no useEffect-based sync (which
  // would trip React 19's setState-in-effect rule).
  const [optimisticAssignee, setOptimisticAssignee] = useState<
    Id<"users"> | null | undefined
  >(undefined);
  const effectiveAssignee =
    optimisticAssignee === undefined
      ? (t.assignedTo ?? null)
      : optimisticAssignee;

  const memberName = (id: Id<"users"> | null): string => {
    if (!id || !members) return "";
    const m = members.find((mm) => mm.userId === id);
    return m?.name ?? m?.email ?? "";
  };

  const focusAnchor = () => {
    // Scope to `.sv-editor-root` so the version-preview clone (which
    // also gets `.ProseMirror` via generateHTML + dangerouslySetInnerHTML)
    // can't steal the scroll target.
    const el = document.querySelector<HTMLElement>(
      `.sv-editor-root [data-thread-id="${CSS.escape(t.threadId)}"]`,
    );
    el?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const assigneeName = memberName(effectiveAssignee);
  return (
    <li
      className={cn(
        "rounded-lg border border-border bg-background p-3",
        detached && "border-dashed opacity-70",
      )}
    >
      <div className="flex items-center gap-2">
        <span className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground">
          {new Date(t.createdAt).toLocaleString()}
        </span>
        {detached && (
          <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            Detached
          </span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={focusAnchor}
            disabled={detached}
            title={detached ? "Original text was deleted" : undefined}
          >
            Show
          </Button>
          {t.resolvedAt === undefined ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void resolve({ threadRowId: t._id, expectedRevision:t.revision })}
            >
              Resolve
            </Button>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void reopen({ threadRowId: t._id, expectedRevision:t.revision })}
            >
              Reopen
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={async () => {
              if (await confirmAction("Delete this comment thread?"))
                void remove({ threadRowId: t._id, expectedRevision:t.revision });
            }}
          >
            Delete
          </Button>
        </div>
      </div>
      {t.quote && (
        <p className="mt-1 truncate rounded-md bg-muted px-2 py-1 text-xs italic text-muted-foreground">
          “{t.quote}”
        </p>
      )}
      {members && members.length > 0 && (
        <div className="mt-2 flex items-center gap-2">
          <label
            htmlFor={`assignee-${t._id}`}
            className="text-[10px] uppercase tracking-[0.14em] text-muted-foreground"
          >
            Assignee
          </label>
          <select
            id={`assignee-${t._id}`}
            value={effectiveAssignee ? String(effectiveAssignee) : ""}
            onChange={(e) => {
              const raw = e.target.value;
              const next =
                raw === "" ? null : (raw as unknown as Id<"users">);
              // Optimistic: reflect the pick immediately so the
              // select doesn't flash back to the old value while
              // the mutation is in flight.
              setOptimisticAssignee(next);
              // Drop the optimistic override once the server
              // responds (success OR error) so the next render
              // reads from the query result again.
              void assign({ threadRowId: t._id, expectedRevision:t.revision, assigneeId: next }).then(
                () => setOptimisticAssignee(undefined),
                () => setOptimisticAssignee(undefined),
              );
            }}
            className="h-7 flex-1 rounded-md border border-border bg-background px-2 text-xs outline-none focus:border-primary"
          >
            <option value="">Unassigned</option>
            {members.map((m) => (
              <option key={String(m._id)} value={String(m.userId)}>
                {m.name ?? m.email}
              </option>
            ))}
          </select>
          {assigneeName && (
            <span
              className="rounded-full bg-primary/10 px-2 py-0.5 text-[10px] text-primary"
              title={assigneeName}
            >
              @{assigneeName.split(" ")[0]}
            </span>
          )}
        </div>
      )}
      <ol className="mt-2 grid gap-1.5">
        {t.messages.map((m, i) => (
          <li
            key={i}
            className="rounded-md bg-muted/50 px-2 py-1.5 text-xs text-foreground"
          >
            {renderCommentBody(m.body)}
          </li>
        ))}
      </ol>
      {t.resolvedAt === undefined && (
        <div className="mt-2 flex items-center gap-2">
          <MentionInput
            value={replyDraft}
            onChange={setReplyDraft}
            workspaceId={workspaceId}
            placeholder="Reply… (type @ to mention)"
            className="flex-1"
            onSubmit={() => {void sendReply();}}
          />
          <Button
            variant="outline"
            size="sm"
            disabled={sendingReply}
            onClick={() => {void sendReply();}}
          >
            Send
          </Button>
        </div>
      )}
    </li>
  );
});

/**
 * References tab — full list of every citable source in the current
 * workspace with a search filter and a one-click insert. Mirrors the
 * ribbon Insert menu but stays open in the sidebar so users can
 * scan a long library while writing.
 */
function ReferencesTab({
  documentId,
  workspaceId,
  style,
  onInsert,
  citeText,
}: {
  documentId: Id<"documents">;
  workspaceId: Id<"workspaces"> | null;
  style: "apa" | "mla" | "ieee" | "chicago";
  onInsert: (inText: string, forSentence?: boolean) => void;
  citeText: () => string;
}) {
  const ui = useUiText();

  const rendered = useQuery(
    api.citations.renderAll,
    workspaceId ? { workspaceId, style } : "skip",
  );
  // Suggestions run on click, not per keystroke: the sentence is
  // captured once and the query stays keyed on it.
  const [citeFor, setCiteFor] = useState<string | null>(null);
  const suggestions = useQuery(
    api.citations.suggest,
    citeFor ? { documentId, text: citeFor, style } : "skip",
  );
  const [filter, setFilter] = useState("");
  const trimmed = filter.trim().toLowerCase();
  // Memoised so a re-render caused by unrelated state (e.g. panel
  // tab switch) doesn't re-run the .filter walk over up to 500
  // sources. Declared BEFORE the early returns so the hook order
  // stays stable across renders (rules-of-hooks).
  const items = useMemo(() => {
    if (rendered === undefined) return [];
    if (!trimmed) return rendered;
    return rendered.filter(
      (r) =>
        r.inText.toLowerCase().includes(trimmed) ||
        r.bibliography.toLowerCase().includes(trimmed),
    );
  }, [rendered, trimmed]);
  if (!workspaceId) {
    return (
      <div className="grid gap-2 p-4 text-xs text-muted-foreground">
        <p className="font-semibold uppercase tracking-[0.14em]">{ui("References")}</p>
        <p className="italic">
          {ui("Move this document into a workspace to browse its citation library.")}</p>
      </div>
    );
  }
  if (rendered === undefined) {
    return (
      <div className="grid gap-2 p-4 text-xs text-muted-foreground">
        <p>{ui("Loading references…")}</p>
      </div>
    );
  }
  return (
    <div className="grid gap-3 p-3">
      <div className="flex items-center gap-2">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {style.toUpperCase()} — {rendered.length}
        </p>
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={rendered.length === 0}
          title={ui("Suggest sources for the selection, or the sentence at the cursor")}
          onClick={() => {
            const text = citeText().trim();
            if (text) setCiteFor(text);
            else toast.error("Put the cursor in a sentence first.");
          }}
        >
          {ui("Suggest")}</Button>
      </div>
      {citeFor && (
        <div className="grid gap-1.5 rounded-md border border-primary/30 bg-primary/5 p-2">
          <div className="flex items-start gap-2">
            <p className="line-clamp-2 flex-1 text-[11px] italic text-muted-foreground">
              {ui("For “")}{citeFor}”
            </p>
            <button
              type="button"
              onClick={() => setCiteFor(null)}
              className="text-muted-foreground hover:text-foreground"
              aria-label={ui("Close suggestions")}
            >
              <X className="size-3.5" />
            </button>
          </div>
          {suggestions === undefined ? (
            <p className="text-xs text-muted-foreground">{ui("Finding sources…")}</p>
          ) : suggestions.length === 0 ? (
            <p className="text-xs italic text-muted-foreground">
              {ui("No matching sources. Save more sources in Research, then try again.")}</p>
          ) : (
            <ul className="grid gap-1">
              {suggestions.map((s) => (
                <li key={s.sourceId}>
                  <button
                    type="button"
                    onClick={() => {
                      onInsert(s.inText, true);
                      setCiteFor(null);
                    }}
                    className="grid w-full gap-0.5 rounded-md bg-background px-2 py-1.5 text-left transition hover:bg-muted"
                  >
                    <span className="text-sm font-medium">{ui("Cite ")}{s.inText}</span>
                    <span className="line-clamp-2 text-[11px] text-muted-foreground">
                      …{s.snippet}…
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      <input
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder={ui("Filter…")}
        className="h-8 rounded-md border border-border bg-background px-2 text-sm outline-none focus:border-primary"
      />
      {items.length === 0 ? (
        <p className="p-2 text-xs italic text-muted-foreground">
          {/* rendered.length === 0 wins over "no matches" so an
              empty workspace never shows a confusing "0 results for
              your filter" message when the library is simply empty. */}
          {rendered.length === 0
            ? ui("No sources yet — import RIS/BibTeX or add via the citation manager.")
            : ui("No matches.")}
        </p>
      ) : (
        <ul className="grid gap-1.5">
          {items.map((item) => (
            <li key={item.sourceId}>
              <button
                type="button"
                onClick={() => onInsert(item.inText)}
                className="grid w-full gap-0.5 rounded-md border border-border bg-background px-3 py-2 text-left transition hover:bg-muted"
              >
                <span className="text-sm font-medium">{item.inText}</span>
                <span className="text-[11px] text-muted-foreground">
                  {item.bibliography}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/**
 * Research tab — reads workspace research sources directly (not the
 * formatted citations surface). Shows each source's raw metadata
 * with an expandable abstract, filtered by a search input. Distinct
 * from References, which lives on the formatted-citation output.
 */
function ResearchTab({
  workspaceId,
}: {
  workspaceId: Id<"workspaces"> | null;
}) {
  const ui = useUiText();

  const sources = useQuery(
    api.researchSources.listForWorkspace,
    workspaceId ? { workspaceId } : "skip",
  );
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const trimmed = filter.trim().toLowerCase();
  const items = useMemo(() => {
    if (sources === undefined) return [];
    if (!trimmed) return sources;
    return sources.filter((s) => {
      const hay = [
        s.title,
        s.content,
        s.journal ?? "",
        s.doi ?? "",
        ...(s.authors ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(trimmed);
    });
  }, [sources, trimmed]);

  if (!workspaceId) {
    return (
      <div className="grid gap-2 p-4 text-xs text-muted-foreground">
        <p className="font-semibold uppercase tracking-[0.14em]">{ui("Research")}</p>
        <p className="italic">
          {ui("Move this document into a workspace to browse its research library.")}</p>
      </div>
    );
  }
  if (sources === undefined) {
    return (
      <div className="grid gap-2 p-4 text-xs text-muted-foreground">
        <p>{ui("Loading research…")}</p>
      </div>
    );
  }
  const toggle = (id: string) => {
    setExpanded((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  return (
    <div className="grid gap-3 p-3">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {ui("Research — ")}{sources.length}
        </p>
        <Link
          href="/dashboard/research"
          className="text-[11px] text-primary underline-offset-4 hover:underline"
        >
          {ui("Open library →")}</Link>
      </div>
      <input
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder={ui("Search title / authors / journal / DOI…")}
        className="h-8 rounded-md border border-border bg-background px-2 text-sm outline-none focus:border-primary"
      />
      {/* researchSources.listForWorkspace caps at 200 server-side.
          Surface that so users with larger libraries know why not
          every source appears — otherwise the sidebar silently
          truncates. */}
      {sources.length >= 200 && (
        <p className="px-1 text-[11px] italic text-muted-foreground">
          {ui("Showing the first 200 sources — open the full library for the complete list.")}</p>
      )}
      {items.length === 0 ? (
        <p className="p-2 text-xs italic text-muted-foreground">
          {sources.length === 0
            ? ui("No sources yet — upload a PDF or import RIS/BibTeX.")
            : ui("No matches.")}
        </p>
      ) : (
        <ul className="grid gap-2">
          {items.map((s) => {
            const isOpen = expanded.has(String(s._id));
            const authorLine =
              s.authors && s.authors.length > 0
                ? s.authors.slice(0, 3).join(", ") +
                  (s.authors.length > 3 ? " et al." : "")
                : "";
            return (
              <li
                key={s._id}
                className="rounded-lg border border-border bg-background p-3"
              >
                <button
                  type="button"
                  onClick={() => toggle(String(s._id))}
                  className="grid w-full gap-1 text-left"
                >
                  <span className="text-sm font-semibold">{s.title}</span>
                  <span className="text-[11px] text-muted-foreground">
                    {[authorLine, s.year, s.journal]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
                {isOpen && (
                  <div className="mt-2 grid gap-1 text-xs text-muted-foreground">
                    {s.content && (
                      <p className="line-clamp-6 whitespace-pre-wrap">
                        {s.content}
                      </p>
                    )}
                    {(s.doi || s.url) && (
                      <p className="text-[11px]">
                        {s.doi && <span>{ui("DOI: ")}{s.doi}</span>}
                        {s.doi && s.url && <span> · </span>}
                        {s.url && (
                          <a
                            href={s.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-primary underline-offset-4 hover:underline"
                          >
                            {ui("Open source")}</a>
                        )}
                      </p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

/**
 * Review tab — authorship-quality checks distinct from Insights
 * (which focuses on readability numbers). Surfaces prose issues
 * users can act on: repeated n-grams, overused words, passive-voice
 * sentences with a short context snippet.
 *
 * All heuristics run client-side against the plain-text extract; no
 * server round-trip. Trade accuracy for speed — we're a hinter, not
 * a linter.
 */
function ReviewTab({ text }: { text: string }) {
  const ui = useUiText();

  const review = useMemo(() => computeReview(text), [text]);
  if (text.trim().length === 0) {
    return (
      <div className="grid gap-2 p-4 text-xs text-muted-foreground">
        <p className="font-semibold uppercase tracking-[0.14em]">{ui("Review")}</p>
        <p className="italic">{ui("Start writing to see prose-quality hints.")}</p>
      </div>
    );
  }
  const total =
    review.duplicates.length +
    review.overused.length +
    review.passiveSamples.length;
  return (
    <GuidedSteps
      summary={
        total === 0
          ? "No repeated phrases, overused words or passive voice found."
          : `${total} writing pattern${total === 1 ? "" : "s"} to review`
      }
      steps={[
        {
          id: "duplicates",
          title: "Duplicate phrases",
          count: review.duplicates.length,
          content: (
            <ul className="grid gap-1">
              {review.duplicates.map((d) => (
                <li
                  key={d.phrase}
                  className="flex items-center justify-between rounded-md border border-border bg-background px-2 py-1 text-xs"
                >
                  <span className="italic">“{d.phrase}”</span>
                  <span className="tabular-nums text-muted-foreground">
                    ×{d.count}
                  </span>
                </li>
              ))}
            </ul>
          ),
        },
        {
          id: "overused",
          title: "Overused words",
          count: review.overused.length,
          content: (
            <ul className="flex flex-wrap gap-1">
              {review.overused.map((w) => (
                <li
                  key={w.word}
                  className="rounded-full border border-border bg-background px-2 py-0.5 text-xs"
                >
                  {w.word}{" "}
                  <span className="text-muted-foreground">×{w.count}</span>
                </li>
              ))}
            </ul>
          ),
        },
        {
          id: "passive",
          title: "Passive voice",
          count: review.passiveSamples.length,
          content: (
            <ul className="grid gap-1">
              {review.passiveSamples.map((p, i) => (
                <li
                  key={i}
                  className="rounded-md border border-border bg-background px-2 py-1 text-xs italic text-muted-foreground"
                >
                  “{p}”
                </li>
              ))}
            </ul>
          ),
        },
      ]}
    />
  );
}

type ReviewReport = {
  duplicates: { phrase: string; count: number }[];
  overused: { word: string; count: number }[];
  passiveSamples: string[];
};

// Common English stop words — excluded from overused-word detection
// so "the / of / and" don't dominate every list.
const STOP_WORDS = new Set([
  "the", "a", "an", "and", "or", "but", "of", "in", "on", "at",
  "to", "for", "with", "by", "from", "as", "is", "are", "was",
  "were", "be", "been", "being", "have", "has", "had", "do", "does",
  "did", "will", "would", "should", "could", "may", "might", "must",
  "this", "that", "these", "those", "it", "its", "they", "them",
  "their", "there", "here", "then", "than", "so", "if", "not", "no",
  "yes", "you", "your", "we", "our", "us", "i", "me", "my", "he",
  "him", "his", "she", "her", "hers", "one", "two", "some", "any",
  "all", "each", "every", "such", "same", "other", "which", "who",
  "what", "where", "when", "why", "how",
]);

function computeReview(text: string): ReviewReport {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return { duplicates: [], overused: [], passiveSamples: [] };
  }

  // Word tokenisation — lowercase, strip punctuation but keep
  // digits so numeric tokens ("2024", "50%") contribute to
  // `words.length` (the overused-word threshold divides by this).
  const words = trimmed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(Boolean);

  // Duplicate 3-grams. Skip windows whose middle-word is a stop
  // word so "one of the" / "in front of" don't dominate.
  const ngramCounts = new Map<string, number>();
  for (let i = 0; i + 2 < words.length; i++) {
    if (STOP_WORDS.has(words[i]) || STOP_WORDS.has(words[i + 2])) continue;
    const ng = `${words[i]} ${words[i + 1]} ${words[i + 2]}`;
    ngramCounts.set(ng, (ngramCounts.get(ng) ?? 0) + 1);
  }
  const duplicates = Array.from(ngramCounts.entries())
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([phrase, count]) => ({ phrase, count }));

  // Overused single words (length ≥ 4, not stopword). Threshold
  // scales with doc length so a 200-word document doesn't flag
  // "however × 3."
  const wordCounts = new Map<string, number>();
  for (const w of words) {
    if (w.length < 4 || STOP_WORDS.has(w)) continue;
    wordCounts.set(w, (wordCounts.get(w) ?? 0) + 1);
  }
  const threshold = Math.max(3, Math.floor(words.length / 200));
  const overused = Array.from(wordCounts.entries())
    .filter(([, count]) => count >= threshold)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([word, count]) => ({ word, count }));

  // Passive-voice sample sentences — same shape as the Insights
  // regex, but we dedupe the samples (the same sentence pasted
  // twice would otherwise appear twice) and filter -ed/-en words
  // that aren't verbs (avoid "children were seven" false matches).
  const sentences = trimmed.split(/[.!?]+(?:\s|$)/).filter(Boolean);
  const passiveRx =
    /\b(am|is|are|was|were|be|been|being)\s+((\S+)\s+){0,2}(\S+(ed|en))\b/i;
  const passiveSamples: string[] = [];
  const seenSamples = new Set<string>();
  for (const s of sentences) {
    if (passiveSamples.length >= 5) break;
    const m = s.match(passiveRx);
    if (!m) continue;
    const participleCandidate = (m[4] ?? "").toLowerCase();
    if (PASSIVE_FALSE_POSITIVES.has(participleCandidate)) continue;
    const clean = s.trim();
    const key = clean.toLowerCase();
    if (seenSamples.has(key)) continue;
    seenSamples.add(key);
    passiveSamples.push(
      clean.length > 160 ? `${clean.slice(0, 157)}…` : clean,
    );
  }

  return { duplicates, overused, passiveSamples };
}

/**
 * Common English words ending in -ed/-en that AREN'T past
 * participles — the passive-voice regex would flag "were seven"
 * or "is often" as passive without this list.
 */
const PASSIVE_FALSE_POSITIVES = new Set<string>([
  "seven",
  "eleven",
  "twelve",
  "ten",
  "even",
  "often",
  "seen",
  "open",
  "children",
  "given",
  "olden",
  "golden",
  "wooden",
  "sudden",
  "hidden",
  "garden",
  "linen",
  "listen",
  "chosen",
]);

function formatDuration(minutes: number): string {
  if (minutes < 1) {
    const seconds = Math.max(1, Math.round(minutes * 60));
    return `${seconds}s`;
  }
  if (minutes < 60) return `${Math.round(minutes)} min`;
  const hours = Math.floor(minutes / 60);
  const rem = Math.round(minutes % 60);
  return `${hours}h ${rem}m`;
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  label,
  badge,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  badge?: number | string | null;
}) {
  // Keep the active tool visible when the rail scrolls on short
  // screens, including when it's switched from outside (e.g. a
  // #thread= comment link).
  const ref = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (active) ref.current?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          ref={ref}
          type="button"
          onClick={onClick}
          aria-label={label}
          aria-pressed={active}
          className={cn(
            "relative flex size-9 shrink-0 items-center justify-center rounded-lg transition",
            active
              ? "bg-primary/10 text-primary"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Icon className="size-4" />
          {badge !== null && badge !== undefined && (
            <span
              className={cn(
                "absolute -right-1 -top-1 min-w-4 rounded-full px-1 text-center text-[9px] font-bold leading-4",
                active
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted-foreground/80 text-background",
              )}
            >
              {badge}
            </span>
          )}
        </button>
      </TooltipTrigger>
      <TooltipContent side="left">{label}</TooltipContent>
    </Tooltip>
  );
}

function GrammarTab({
  loading,
  issues,
  error,
  onApply,
  onDismiss,
}: {
  loading: boolean;
  issues: GrammarIssue[] | null;
  error: string | null;
  onApply: (i: GrammarIssue) => void;
  onDismiss: (i: GrammarIssue) => void;
}) {
  const ui = useUiText();

  if (loading && (!issues || issues.length === 0)) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 p-8 text-sm text-muted-foreground">
        <Loader2 className="size-4 animate-spin" />
        {ui("Scanning your writing…")}</div>
    );
  }

  if (error && (!issues || issues.length === 0)) {
    return (
      <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
        <AlertTriangle className="size-5 text-destructive" />
        <p className="font-medium text-foreground">{ui("Couldn't check your writing.")}</p>
        <p className="text-xs">{error}</p>
      </div>
    );
  }

  if (!issues || issues.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 p-8 text-center text-sm text-muted-foreground">
        <Check className="size-5 text-primary" />
        <p className="font-medium text-foreground">{ui("Looks clean.")}</p>
        <p className="text-xs">
          {ui("Live suggestions will appear here as you write.")}</p>
      </div>
    );
  }

  return (
    <GuidedSteps
      summary={`${issues.length} suggestion${issues.length === 1 ? "" : "s"} to review`}
      steps={GRAMMAR_ORDER.map((category) => {
        const items = issues.filter((i) => i.category === category);
        return {
          id: category,
          title: category[0].toUpperCase() + category.slice(1),
          count: items.length,
          content: (
            <ul className="grid gap-3">
              {items.map((issue, i) => (
                <li key={i} className="grid gap-2">
                  <p className="text-xs text-muted-foreground">
                    {issue.explanation}
                  </p>
                  <div className="grid gap-1 text-sm">
                    <p className="whitespace-pre-wrap rounded-md bg-muted p-2 text-secondary-foreground line-through">
                      {issue.original}
                    </p>
                    <p className="whitespace-pre-wrap rounded-md bg-primary/10 p-2 font-medium text-foreground">
                      {issue.suggestion}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => onApply(issue)}>
                      <Check className="size-3.5" />{ui(" Apply")}</Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => onDismiss(issue)}
                    >
                      {ui("Dismiss")}</Button>
                  </div>
                </li>
              ))}
            </ul>
          ),
        };
      })}
    />
  );
}

// Most severe first, like Grammarly's "Strongest → Weak" steps.
const GRAMMAR_ORDER: GrammarCategory[] = [
  "spelling",
  "grammar",
  "clarity",
  "style",
  "other",
];

type GuidedStep = {
  id: string;
  title: string;
  count: number;
  content: React.ReactNode;
};

/**
 * Grammarly-style "recommended steps": a summary, then one step per
 * group in order. Only the current step is open; "Next" jumps to the
 * next step that still has items, and a step whose items are all
 * handled closes by itself. Any step can be opened by clicking it.
 */
function GuidedSteps({
  summary,
  steps,
}: {
  summary: string;
  steps: GuidedStep[];
}) {
  const ui = useUiText();

  const [chosen, setChosen] = useState<string>();
  const pending = steps.filter((s) => s.count > 0);
  const current =
    pending.find((s) => s.id === chosen) ?? pending[0] ?? null;
  const next = current
    ? pending[pending.indexOf(current) + 1] ?? null
    : null;
  return (
    <div className="grid gap-4 p-4">
      <p className="text-sm font-medium text-foreground">{summary}</p>
      <ol className="ms-2 border-s border-border">
        {steps.map((step) => {
          const open = step === current;
          const done = step.count === 0;
          return (
            <li key={step.id} className="relative ps-5 pb-4 last:pb-0">
              <span
                className={cn(
                  "absolute -start-[7px] top-1 flex size-3.5 items-center justify-center rounded-full border bg-card",
                  done
                    ? "border-primary bg-primary text-primary-foreground"
                    : open
                      ? "border-primary"
                      : "border-border",
                )}
              >
                {done && <Check className="size-2.5" />}
              </span>
              <button
                type="button"
                disabled={done}
                onClick={() => setChosen(step.id)}
                aria-expanded={open}
                className={cn(
                  "flex w-full items-center justify-between text-left text-sm",
                  open ? "font-semibold text-foreground" : "text-muted-foreground",
                  !done && !open && "hover:text-foreground",
                )}
              >
                {step.title}
                <span className="tabular-nums text-xs">{step.count || ""}</span>
              </button>
              {open && (
                <div className="mt-3 grid gap-3">
                  {step.content}
                  {next && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="justify-self-start"
                      onClick={() => setChosen(next.id)}
                    >
                      {ui("Next: ")}{next.title} <ArrowRight className="size-3.5" />
                    </Button>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/**
 * Passages that show patterns common in AI-generated text, each with
 * a reason. Hints to review, never a verdict or score.
 */
function AiCheckTab({
  documentId,
  scanText,
  onSelect,
}: {
  documentId: Id<"documents">;
  scanText: () => string;
  onSelect: (text: string) => void;
}) {
  const ui = useUiText();

  const check = useAction(api.ai.aiCheck.checkPassages);
  const [flags, setFlags] = useState<{ text: string; reason: string }[] | null>(null);
  const [checking, setChecking] = useState(false);
  const onCheck = async () => {
    setChecking(true);
    try {
      setFlags(await check({ documentId, text: scanText() }));
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't check the writing."));
    } finally {
      setChecking(false);
    }
  };
  return (
    <div className="grid gap-4 p-4">
      <Button
        size="sm"
        onClick={() => void onCheck()}
        disabled={checking}
        title={ui("Checks the selection, or the start of the document")}
      >
        {checking ? (
          <Loader2 className="size-3.5 animate-spin" />
        ) : (
          <ScanText className="size-3.5" />
        )}
        {ui("Check document")}</Button>
      <p className="text-xs text-muted-foreground">
        {ui("Pattern-based hints, not proof. Writing can match these patterns without AI, and AI text can avoid them.")}</p>
      {flags !== null && (
        <div className="grid gap-2">
          <p className="text-sm font-medium text-foreground">
            {flags.length === 0
              ? ui("Nothing stood out.")
              : `${flags.length} worth reviewing`}
          </p>
          {flags.map((f) => (
            <div
              key={f.text}
              className="grid gap-1.5 rounded-lg border border-border bg-background p-3"
            >
              <button
                type="button"
                className="text-left text-sm text-foreground hover:underline"
                onClick={() => onSelect(f.text)}
              >
                {f.text}
              </button>
              <p className="text-xs text-muted-foreground">{f.reason}</p>
              <Button
                size="sm"
                variant="ghost"
                className="justify-self-start"
                onClick={() => setFlags((prev) => prev?.filter((x) => x !== f) ?? null)}
              >
                {ui("Dismiss")}</Button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Claims marked in this document with their support status. Only
 * claims whose marked text is still in the doc are listed.
 */
function ClaimsTab({
  documentId,
  liveIds,
  hasSelection,
  onMark,
  onMarkText,
  scanText,
  onRemove,
}: {
  documentId: Id<"documents">;
  liveIds: ReadonlySet<string>;
  hasSelection: boolean;
  onMark: () => void;
  onMarkText: (text: string) => void;
  scanText: () => string;
  onRemove: (claimId: Id<"claims">) => void;
}) {
  const ui = useUiText();

  const detectClaims = useAction(api.ai.claimActions.detectClaims);
  const [suggestions, setSuggestions] = useState<string[] | null>(null);
  const [detecting, setDetecting] = useState(false);
  const onDetect = async () => {
    setDetecting(true);
    try {
      const found = await detectClaims({ documentId, text: scanText() });
      // Already-marked claims aren't news.
      setSuggestions(found.filter((f) => !claims.some((c) => c.text === f)));
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't detect claims."));
    } finally {
      setDetecting(false);
    }
  };
  const takeSuggestion = (s: string, mark: boolean) => {
    if (mark) onMarkText(s);
    setSuggestions((prev) => prev?.filter((x) => x !== s) ?? null);
  };
  const all = useQuery(api.claims.listForDocument, { documentId });
  const claims = (all ?? [])
    .filter((c) => liveIds.has(c._id))
    .map((c) => ({
      ...c,
      supporting: c.evidence.filter((e) => e.role === "supporting").length,
      conflicting: c.evidence.filter((e) => e.role === "conflicting").length,
    }));
  const findEvidence = useAction(api.ai.claimActions.findEvidence);
  const [finding, setFinding] = useState<Id<"claims"> | null>(null);
  const onFind = async (claimId: Id<"claims">) => {
    setFinding(claimId);
    try {
      const r = await findEvidence({ claimId });
      toast.success(
        r.supporting + r.conflicting === 0
          ? "No supporting or conflicting evidence in your sources."
          : `Found ${r.supporting} supporting, ${r.conflicting} conflicting.`,
      );
    } catch (err) {
      toast.error(errorMessage(err, "Couldn't check the sources."));
    } finally {
      setFinding(null);
    }
  };
  const unsupported = claims.filter((c) => c.supporting === 0).length;
  return (
    <div className="grid gap-4 p-4">
      <div className="grid gap-2">
        <Button size="sm" onClick={onMark} disabled={!hasSelection}>
          <BadgeCheck className="size-3.5" />{ui(" Mark selection as claim")}</Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => void onDetect()}
          disabled={detecting}
          title={ui("Scans the selection, or the start of the document")}
        >
          {detecting ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Sparkles className="size-3.5" />
          )}
          {ui("Detect claims")}</Button>
      </div>
      {suggestions !== null && (
        <div className="grid gap-2 rounded-lg border border-primary/30 bg-primary/5 p-3">
          <p className="text-xs font-semibold text-foreground">
            {suggestions.length === 0
              ? ui("No new claims found.")
              : `${suggestions.length} suggested claim${suggestions.length === 1 ? "" : "s"}`}
          </p>
          {suggestions.map((s) => (
            <div key={s} className="grid gap-1.5 rounded-md bg-background p-2">
              <p className="text-xs text-foreground">{s}</p>
              <div className="flex gap-1">
                <Button size="sm" onClick={() => takeSuggestion(s, true)}>
                  {ui("Mark")}</Button>
                <Button size="sm" variant="ghost" onClick={() => takeSuggestion(s, false)}>
                  {ui("Dismiss")}</Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {all === undefined ? (
        <Loader2 className="mx-auto size-4 animate-spin text-muted-foreground" />
      ) : claims.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {ui("Select a sentence that makes a claim and mark it, to track whether your sources support it.")}</p>
      ) : (
        <>
          <p className="text-sm font-medium text-foreground">
            {claims.length}{ui(" claim")}{claims.length === 1 ? "" : "s"}
            {unsupported > 0 && ` · ${unsupported} unsupported`}
          </p>
          <ul className="grid gap-2">
            {claims.map((c) => (
              <li
                key={c._id}
                className="grid gap-2 rounded-lg border border-border bg-background p-3"
              >
                <button
                  type="button"
                  className="text-left text-sm text-foreground hover:underline"
                  onClick={() =>
                    document
                      .querySelector(
                        `.sv-editor-root [data-claim-id="${CSS.escape(c._id)}"]`,
                      )
                      ?.scrollIntoView({ behavior: "smooth", block: "center" })
                  }
                >
                  {c.text}
                </button>
                {c.evidence.length > 0 && (
                  <ul className="grid gap-1.5">
                    {c.evidence.map((e, i) => (
                      <li key={i} className="text-xs">
                        <span
                          className={cn(
                            "font-semibold",
                            e.role === "supporting" ? "text-primary" : "text-amber-700 dark:text-amber-400",
                          )}
                        >
                          {e.role === "supporting" ? ui("Supports") : ui("Conflicts")}:
                        </span>{" "}
                        <span className="text-foreground">{e.sourceTitle}</span>
                        {e.quote && (
                          <span className="block italic text-muted-foreground">
                            “{e.quote}”
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex items-center justify-between text-xs">
                  <span
                    className={cn(
                      "rounded-full px-2 py-0.5 font-semibold",
                      c.supporting > 0
                        ? "bg-primary/10 text-primary"
                        : "bg-amber-500/15 text-amber-700 dark:text-amber-400",
                    )}
                  >
                    {c.supporting > 0
                      ? `Supported · ${c.supporting} source${c.supporting === 1 ? "" : "s"}`
                      : ui("Unsupported")}
                    {c.conflicting > 0 && ` · ${c.conflicting} conflicting`}
                  </span>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={finding !== null}
                      onClick={() => void onFind(c._id)}
                    >
                      {finding === c._id && <Loader2 className="size-3.5 animate-spin" />}
                      {ui("Find evidence")}</Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => onRemove(c._id)}
                    >
                      {ui("Unmark")}</Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

function AiTab({
  hasSelection,
  loading,
  allowedIntents,
  planName,
  onRun,
  active,
  onAccept,
  onReject,
  onRate,
}: {
  hasSelection: boolean;
  loading: RewriteIntent | null;
  allowedIntents: string[] | null;
  planName: string | null;
  onRun: (i: RewriteIntent) => void;
  active: ActiveSuggestion | null;
  onAccept: () => void;
  onReject: () => void;
  onRate: (rating: "up" | "down") => void;
}) {
  const ui = useUiText();

  // Which thumb was pressed for the current suggestion; resets when a
  // new request arrives.
  const [rated, setRated] = useState<{ id: string; rating: "up" | "down" }>();
  const rating = rated?.id === active?.requestId ? rated?.rating : undefined;
  return (
    <div className="grid gap-4 p-4">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {ui("Rewrite selection")}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {hasSelection
            ? ui("Pick an action to transform your selected text.")
            : ui("Continue works from the cursor. Others need a selection.")}
        </p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          {AI_ACTIONS.map(({ intent, label, hint, icon: Icon, requiresSelection }) => {
            const gate = checkPlanGate(allowedIntents, intent, planName);
            const locked = gate.locked;
            const disabled =
              locked ||
              loading !== null ||
              (requiresSelection && !hasSelection);
            const tooltip =
              gate.reason ??
              (requiresSelection && !hasSelection
                ? "Select some text first."
                : hint);
            // Wrap in a span so the tooltip renders even when the
            // button is disabled — Safari/Firefox drop `title`
            // events on `<button disabled>`.
            return (
              <span
                key={intent}
                title={tooltip}
                className="block"
              >
                <button
                  type="button"
                  onClick={() => onRun(intent)}
                  disabled={disabled}
                  aria-disabled={disabled || undefined}
                  tabIndex={locked ? -1 : 0}
                  aria-label={locked ? `${label} — locked` : label}
                  className={cn(
                    "relative flex w-full flex-col items-start gap-1 rounded-lg border border-border bg-background p-3 text-left transition",
                    "hover:border-primary/40 hover:bg-primary/5",
                    "disabled:cursor-not-allowed disabled:opacity-60 disabled:hover:border-border disabled:hover:bg-background",
                    locked && "border-dashed",
                  )}
                >
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
                    {loading === intent ? (
                      <Loader2 className="size-3.5 animate-spin text-primary" />
                    ) : locked ? (
                      <Lock className="size-3.5 text-muted-foreground" />
                    ) : (
                      <Icon className="size-3.5 text-primary" />
                    )}
                    {ui(label)}
                  </span>
                  <span className="text-[10px] text-muted-foreground">
                    {locked ? `Upgrade from ${planName ?? "Free"}` : hint}
                  </span>
                  {locked && (
                    <span className="absolute right-2 top-2 rounded-full bg-primary/10 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.14em] text-primary">
                      {ui("Pro")}</span>
                  )}
                </button>
              </span>
            );
          })}
        </div>
        {allowedIntents !== null &&
          AI_ACTIONS.some((a) => checkPlanGate(allowedIntents, a.intent).locked) && (
            <p className="mt-3 rounded-md border border-primary/30 bg-primary/5 p-2 text-[11px] text-primary">
              <Link
                href="/dashboard/subscription"
                className="font-semibold underline-offset-2 hover:underline"
              >
                {ui("Upgrade your plan")}</Link>{" "}
              {ui("to unlock the locked actions.")}</p>
          )}
      </div>

      {active && (
        <div className="rounded-lg border border-primary/30 bg-primary/5 p-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
            {active.intent}{ui(" suggestion")}</p>
          <div className="mt-3 grid gap-2 text-sm">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                {ui("Original")}</p>
              <p className="mt-1 whitespace-pre-wrap rounded-md bg-background p-2 text-secondary-foreground">
                {active.original}
              </p>
            </div>
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">
                {ui("Rewritten")}</p>
              <p className="mt-1 whitespace-pre-wrap rounded-md bg-background p-2 font-medium text-foreground">
                {active.rewritten}
              </p>
            </div>
          </div>
          <div className="mt-3 flex gap-2">
            <Button size="sm" onClick={onAccept}>
              <Check className="size-3.5" />{ui(" Accept")}</Button>
            <Button size="sm" variant="outline" onClick={onReject}>
              <X className="size-3.5" />{ui(" Reject")}</Button>
            {active.requestId && (
              <div className="ms-auto flex gap-1">
                {(["up", "down"] as const).map((r) => {
                  const Icon = r === "up" ? ThumbsUp : ThumbsDown;
                  return (
                    <Button
                      key={r}
                      size="icon-sm"
                      variant="ghost"
                      aria-label={r === "up" ? ui("Good suggestion") : ui("Bad suggestion")}
                      aria-pressed={rating === r}
                      className={rating === r ? "text-primary" : undefined}
                      onClick={() => {
                        setRated({ id: active.requestId!, rating: r });
                        onRate(r);
                      }}
                    >
                      <Icon className="size-3.5" />
                    </Button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

const SOURCE_LABEL: Record<VersionSummary["source"], string> = {
  auto: "Autosave",
  manual: "Saved",
  "restore-checkpoint": "Before restore",
};

function HistoryTab({
  versions,
  onSave,
  onRestore,
  onPreview,
  previewingId,
  preview,
  previewMode,
  onSetPreviewMode,
  diffChunks,
  saving,
  restoringId,
}: {
  versions: VersionSummary[] | undefined;
  onSave: (label?: string) => void;
  onRestore: (id: Id<"versions">) => void;
  onPreview: (id: Id<"versions">) => void;
  previewingId: Id<"versions"> | null;
  preview: { title: string; html: string; text: string } | null;
  previewMode: "formatted" | "diff";
  onSetPreviewMode: (m: "formatted" | "diff") => void;
  diffChunks:
    | { added?: boolean; removed?: boolean; value: string }[]
    | null;
  saving: boolean;
  restoringId: Id<"versions"> | null;
}) {
  const ui = useUiText();

  const [label, setLabel] = useState("");
  const groups = useMemo(() => groupVersionsByDay(versions ?? []), [versions]);

  const submitSave = () => {
    onSave(label.trim() || undefined);
    setLabel("");
  };

  return (
    <div className="grid gap-3 p-3">
      <div className="rounded-lg border border-border bg-muted/40 p-3">
        <p className="text-xs font-semibold text-foreground">{ui("Save a version")}</p>
        <p className="mt-1 text-[11px] text-muted-foreground">
          {ui("Bookmark the current state so you can return to it later. Autosave keeps its own timeline every 5 minutes.")}</p>
        <input
          type="text"
          value={label}
          onChange={(e) => setLabel(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submitSave();
            }
          }}
          placeholder={ui("Optional label (e.g. Final draft)")}
          className="mt-3 w-full rounded-md border border-input bg-background px-2.5 py-1.5 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
        />
        <Button
          size="sm"
          className="mt-2 w-full"
          onClick={submitSave}
          disabled={saving}
        >
          {saving ? (
            <Loader2 className="size-3.5 animate-spin" />
          ) : (
            <Save className="size-3.5" />
          )}
          {saving ? ui("Saving…") : ui("Save version")}
        </Button>
      </div>

      {versions === undefined && (
        <div className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          {ui("Loading history…")}</div>
      )}

      {versions && versions.length === 0 && (
        <div className="rounded-lg border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
          {ui("No versions yet. One will appear after your first edit.")}</div>
      )}

      {groups.map((group) => (
        <div key={group.key} className="grid gap-2">
          <p className="ps-1 pt-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {ui(group.label)}
          </p>
          <ul className="grid gap-2">
            {group.items.map((v) => (
              <li
                key={v._id}
                className="rounded-lg border border-border bg-background"
              >
                <button
                  type="button"
                  onClick={() => onPreview(v._id)}
                  className={cn(
                    "flex w-full items-start justify-between gap-2 p-3 text-left transition hover:bg-muted",
                    previewingId === v._id && "bg-muted",
                  )}
                >
                  <div className="min-w-0">
                    <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-primary">
                      <Clock className="size-3" />
                      {SOURCE_LABEL[v.source]}
                    </p>
                    <p className="mt-1 truncate text-sm font-medium text-foreground">
                      {v.title || "Untitled"}
                    </p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatVersionTime(v._creationTime)}
                    </p>
                    {v.label && (
                      <p className="mt-1 text-[11px] italic text-muted-foreground">
                        “{v.label}”
                      </p>
                    )}
                  </div>
                </button>
                {previewingId === v._id && (
                  <div className="border-t border-border p-3">
                    {preview === null ? (
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Loader2 className="size-3 animate-spin" />{ui(" Loading preview…")}</div>
                    ) : (
                      <>
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                              {ui("Preview")}</p>
                            <p className="mt-0.5 truncate text-sm font-medium">
                              {preview.title || "Untitled"}
                            </p>
                          </div>
                          <div className="flex items-center gap-0.5 rounded-md border border-border bg-background p-0.5">
                            <PreviewModeButton
                              active={previewMode === "formatted"}
                              onClick={() => onSetPreviewMode("formatted")}
                              label={ui("Formatted")}
                            />
                            <PreviewModeButton
                              active={previewMode === "diff"}
                              onClick={() => onSetPreviewMode("diff")}
                              label={ui("Diff")}
                            />
                          </div>
                        </div>
                        {previewMode === "formatted" ? (
                          <FormattedPreview
                            html={preview.html}
                            emptyText={
                              preview.text.trim().length === 0
                                ? "(empty)"
                                : null
                            }
                          />
                        ) : (
                          <DiffView chunks={diffChunks} />
                        )}
                      </>
                    )}
                    <Button
                      size="sm"
                      className="mt-3 w-full"
                      disabled={restoringId !== null}
                      onClick={() => onRestore(v._id)}
                    >
                      {restoringId === v._id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <RotateCcw className="size-3.5" />
                      )}
                      {ui("Restore this version")}</Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

/**
 * Bucket versions into Today / Yesterday / Earlier (grouped further by
 * date) so the list scans easily even with many entries.
 */
function groupVersionsByDay(
  versions: VersionSummary[],
): { key: string; label: string; items: VersionSummary[] }[] {
  const startOfDay = (ts: number) => {
    const d = new Date(ts);
    d.setHours(0, 0, 0, 0);
    return d.getTime();
  };
  const todayStart = startOfDay(Date.now());
  const yesterdayStart = todayStart - 24 * 60 * 60 * 1000;
  const buckets = new Map<
    string,
    { key: string; label: string; items: VersionSummary[]; order: number }
  >();
  for (const v of versions) {
    const dayStart = startOfDay(v._creationTime);
    let key: string;
    let label: string;
    let order: number;
    if (dayStart === todayStart) {
      key = "today";
      label = "Today";
      order = 0;
    } else if (dayStart === yesterdayStart) {
      key = "yesterday";
      label = "Yesterday";
      order = 1;
    } else {
      key = String(dayStart);
      label = new Date(dayStart).toLocaleDateString(undefined, {
        weekday: "short",
        month: "short",
        day: "numeric",
      });
      order = 2 + (todayStart - dayStart);
    }
    const b = buckets.get(key);
    if (b) b.items.push(v);
    else buckets.set(key, { key, label, items: [v], order });
  }
  return [...buckets.values()].sort((a, b) => a.order - b.order);
}

function formatVersionTime(ts: number): string {
  const diff = Date.now() - ts;
  const mins = Math.round(diff / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs} hr ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days} day${days === 1 ? "" : "s"} ago`;
  return new Date(ts).toLocaleDateString();
}

function PreviewModeButton({
  active,
  onClick,
  label,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded px-2 py-0.5 text-[10px] font-semibold transition",
        active
          ? "bg-primary text-primary-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
}

/**
 * Renders the version's HTML in a scrollable, prose-styled panel.
 * The HTML is produced server-side via Tiptap's `generateHTML` from
 * the same JSON stored in `versions.contentJson`, so it's trusted:
 * anything a user could type into their own editor gets rendered as
 * their own editor renders it. No sanitisation library needed because
 * Tiptap emits a fixed set of tags for a fixed set of extensions.
 */
function FormattedPreview({
  html,
  emptyText,
}: {
  html: string;
  emptyText: string | null;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  // Historical previews may reference image storage that has since
  // been deleted (org offboarding, GC sweeper). `dangerouslySetInnerHTML`
  // strips inline handlers, so we attach an `onerror` listener after
  // mount that swaps broken `<img>` for a compact placeholder note.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const imgs = el.querySelectorAll<HTMLImageElement>("img");
    const swap = (img: HTMLImageElement) => {
      const label = document.createElement("span");
      label.className =
        "inline-flex items-center gap-1 rounded-md border border-dashed border-border bg-background/60 px-2 py-1 text-xs italic text-muted-foreground";
      label.textContent = `Image unavailable${img.alt ? `: ${img.alt}` : ""}`;
      img.replaceWith(label);
    };
    const handlers: Array<() => void> = [];
    imgs.forEach((img) => {
      if (img.complete && img.naturalWidth === 0) {
        swap(img);
        return;
      }
      const onErr = () => swap(img);
      img.addEventListener("error", onErr);
      handlers.push(() => img.removeEventListener("error", onErr));
    });
    return () => handlers.forEach((off) => off());
  }, [html]);

  if (emptyText) {
    return (
      <p className="mt-2 rounded-md bg-muted p-2 text-xs italic text-muted-foreground">
        {emptyText}
      </p>
    );
  }
  return (
    <div
      ref={containerRef}
      className="prose prose-sm mt-2 max-h-64 max-w-none overflow-y-auto rounded-md bg-muted p-3 text-secondary-foreground [&_a]:text-primary [&_h1]:text-base [&_h2]:text-sm [&_h3]:text-sm [&_p]:my-1 [&_table]:w-full [&_th]:border [&_th]:border-border [&_th]:px-1 [&_th]:py-0.5 [&_td]:border [&_td]:border-border [&_td]:px-1 [&_td]:py-0.5"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/**
 * Word-level diff between the version and the current draft. Chunks
 * with `added` render green (present in current, absent in version),
 * `removed` render red strike-through (present in version, absent in
 * current), everything else neutral. If there are no changes at all,
 * show a friendly no-op state instead of an empty block.
 */
function DiffView({
  chunks,
}: {
  chunks: { added?: boolean; removed?: boolean; value: string }[] | null;
}) {
  const ui = useUiText();

  if (chunks === null) {
    return (
      <p className="mt-2 rounded-md bg-muted p-2 text-xs text-muted-foreground">
        {ui("Diff unavailable.")}</p>
    );
  }
  const hasChanges = chunks.some((c) => c.added || c.removed);
  if (!hasChanges) {
    return (
      <p className="mt-2 rounded-md bg-primary/5 p-2 text-xs text-primary">
        {ui("No text changes vs. current draft.")}</p>
    );
  }
  return (
    <div className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-md bg-muted p-3 text-xs leading-5">
      {chunks.map((chunk, i) => {
        if (chunk.added) {
          return (
            <span
              key={i}
              className="rounded-sm bg-primary/20 text-foreground"
            >
              {chunk.value}
            </span>
          );
        }
        if (chunk.removed) {
          return (
            <span
              key={i}
              className="rounded-sm bg-destructive/15 text-destructive line-through"
            >
              {chunk.value}
            </span>
          );
        }
        return (
          <span key={i} className="text-secondary-foreground">
            {chunk.value}
          </span>
        );
      })}
    </div>
  );
}
