import {useUiText} from "@/i18n/use-ui-text";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export const authInputClass =
  "h-10 w-full rounded-md border-input bg-background aria-[invalid=true]:border-destructive aria-[invalid=true]:ring-2 aria-[invalid=true]:ring-destructive/30";

export function PasswordStrength({ value }: { value: string }) {
  const ui = useUiText();

  if (!value) return null;

  const checks = [
    value.length >= 10,
    /[a-z]/.test(value),
    /[A-Z]/.test(value),
    /[0-9]/.test(value),
    /[^A-Za-z0-9]/.test(value),
  ];
  const score = checks.filter(Boolean).length;
  const level = score <= 2 ? "weak" : score <= 4 ? "medium" : "strong";
  const colors = {
    weak: "bg-red-500",
    medium: "bg-yellow-500",
    strong: "bg-green-500",
  } as const;
  const labels = {
    weak: "Weak password",
    medium: "Good password",
    strong: "Strong password",
  } as const;

  return (
    <div className="mt-2 space-y-1.5" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[0, 1, 2].map((segment) => (
          <span
            key={segment}
            className={`h-1 flex-1 rounded-full ${segment < (level === "weak" ? 1 : level === "medium" ? 2 : 3) ? colors[level] : "bg-muted"}`}
          />
        ))}
      </div>
      <p className="text-[11px] text-muted-foreground">
        {ui(labels[level])}{ui(". Use 10+ characters, upper- and lowercase letters, a number, and a symbol.")}</p>
    </div>
  );
}

/**
 * A labeled field that flags itself as invalid (red border + ring) when
 * `error` is set, but does not render inline error text. Errors are surfaced
 * via toast on submit, so the form never grows when validation fails.
 * The message is still announced to screen readers via `sr-only`.
 */
export function AuthField({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: ReactNode;
}) {
  const ui = useUiText();

  // The <label> wraps the control, so the two are linked without ids
  // (the caption used to float free: screen readers and getByLabel
  // couldn't tell which input it named).
  return (
    <div>
    <label className="grid gap-2" data-invalid={error ? "true" : undefined}>
      <span
        className={cn(
          "text-sm font-medium leading-none",
          error && "text-destructive",
        )}
      >
        {ui(label)}
      </span>
      {children}
    </label>
      {error ? (
        <p className="sr-only" role="alert">
          {ui(error)}
        </p>
      ) : null}
    </div>
  );
}
