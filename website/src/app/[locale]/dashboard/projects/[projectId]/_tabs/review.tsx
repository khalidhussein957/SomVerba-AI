"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { api } from "@/lib/postgres/project-api";
import type { Id } from "@/lib/postgres/ids";
import { useAction, useMutation, useQuery } from "@/lib/postgres/project-api";
import { ClipboardCheck, Loader2, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn, errorMessage } from "@/lib/utils";

/**
 * Review tab. One button to trigger a review, latest report at the
 * top with per-dimension scores + findings + suggestions, older
 * reports collapsed underneath.
 */
export function ReviewTab({
  projectId,
}: {
  projectId: Id<"academicProjects">;
}) {
  const ui = useUiText();

  const reviews = useQuery(api.projectReviews.listForProject, { projectId });
  const generate = useAction(api.ai.projectActions.generateReview);
  const remove = useMutation(api.projectReviews.remove);
  const [generating, setGenerating] = useState(false);

  const onGenerate = async () => {
    setGenerating(true);
    try {
      await generate({ projectId });
      toast.success("Review generated.");
    } catch (err) {
      toast.error(errorMessage(err, "Review failed."));
    } finally {
      setGenerating(false);
    }
  };

  const latest = reviews?.[0];
  const older = reviews?.slice(1) ?? [];

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-primary/30 bg-primary/5 p-5">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Sparkles className="size-4 text-primary" />
          {ui("AI academic quality review")}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {ui("Scores your drafted sections across seven axes (grammar, tone, structure, flow, argument, citations, research) and produces a summary + actionable suggestions.")}</p>
        <Button
          className="mt-4"
          onClick={() => void onGenerate()}
          disabled={generating}
        >
          {generating ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <ClipboardCheck className="size-4" />
          )}
          {latest ? ui("Regenerate review") : ui("Generate review")}
        </Button>
      </div>

      {reviews === undefined && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />{ui(" Loading reviews…")}</div>
      )}

      {reviews && reviews.length === 0 && (
        <div className="rounded-2xl border border-dashed border-border bg-muted/40 p-8 text-center text-sm text-muted-foreground">
          {ui("No reviews yet. Draft a section or two, then generate a review.")}</div>
      )}

      {latest && <ReviewCard review={latest} onDelete={() => void remove({ reviewId: latest._id })} highlight />}
      {older.length > 0 && (
        <div>
          <p className="text-xs uppercase tracking-[0.14em] text-muted-foreground">
            {ui("History")}</p>
          <ul className="mt-3 grid gap-3">
            {older.map((r) => (
              <ReviewCard
                key={r._id}
                review={r}
                onDelete={() => void remove({ reviewId: r._id })}
              />
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function ReviewCard({
  review,
  onDelete,
  highlight,
}: {
  review: {
    _id: Id<"projectReviews">;
    _creationTime: number;
    overallScore?: number;
    summary: string;
    dimensions: {
      dimension: string;
      score: number;
      findings: string[];
      suggestions: string[];
    }[];
  };
  onDelete: () => void;
  highlight?: boolean;
}) {
  const ui = useUiText();

  return (
    <div
      className={cn(
        "rounded-2xl border p-5",
        highlight
          ? "border-primary/40 bg-primary/5"
          : "border-border bg-card",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {new Date(review._creationTime).toLocaleString()}
          </p>
          {review.overallScore !== undefined && (
            <p className="mt-1 text-2xl font-semibold tracking-tight">
              {review.overallScore.toFixed(1)} / 10
            </p>
          )}
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={ui("Delete review")}
          onClick={onDelete}
          className="text-destructive hover:bg-destructive/10"
        >
          <Trash2 className="size-3.5" />
        </Button>
      </div>
      {review.summary && (
        <p className="mt-3 text-sm leading-6 text-foreground">
          {review.summary}
        </p>
      )}
      {review.dimensions.length > 0 && (
        <ul className="mt-4 grid gap-3">
          {review.dimensions.map((d) => (
            <li
              key={d.dimension}
              className="rounded-lg border border-border bg-background p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold uppercase tracking-[0.14em] text-foreground">
                  {d.dimension}
                </p>
                <span
                  className={cn(
                    "rounded-full px-2 py-0.5 text-[10px] font-semibold",
                    d.score >= 8
                      ? "bg-primary/15 text-primary"
                      : d.score >= 5
                        ? "bg-accent text-accent-foreground"
                        : "bg-destructive/10 text-destructive",
                  )}
                >
                  {d.score.toFixed(1)} / 10
                </span>
              </div>
              {d.findings.length > 0 && (
                <div className="mt-2">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                    {ui("Findings")}</p>
                  <ul className="mt-1 grid list-disc gap-1 pl-5 text-xs text-foreground">
                    {d.findings.map((f, i) => (
                      <li key={i}>{f}</li>
                    ))}
                  </ul>
                </div>
              )}
              {d.suggestions.length > 0 && (
                <div className="mt-2">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-primary">
                    {ui("Suggestions")}</p>
                  <ul className="mt-1 grid list-disc gap-1 pl-5 text-xs text-foreground">
                    {d.suggestions.map((s, i) => (
                      <li key={i}>{s}</li>
                    ))}
                  </ul>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
