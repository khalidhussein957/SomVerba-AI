import type { ReactNode } from "react";
import { Label } from "@/components/ui/label";

export const authInputClass = "h-10 w-full rounded-md border-input bg-background";

export function PasswordStrength({ value }: { value: string }) {
  if (!value) return null;

  const checks = [
    value.length >= 8,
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
  const labels = { weak: "Weak password", medium: "Good password", strong: "Strong password" } as const;

  return (
    <div className="mt-2 space-y-1.5" aria-live="polite">
      <div className="flex gap-1" aria-hidden="true">
        {[0, 1, 2].map((segment) => <span key={segment} className={`h-1 flex-1 rounded-full ${segment < (level === "weak" ? 1 : level === "medium" ? 2 : 3) ? colors[level] : "bg-muted"}`} />)}
      </div>
      <p className="text-[11px] text-muted-foreground">{labels[level]}. Use 8+ characters, upper- and lowercase letters, a number, and a symbol.</p>
    </div>
  );
}

export function AuthField({ label, error, children }: { label: string; error?: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <Label>{label}</Label>
      {children}
      {error ? <p className="text-xs font-normal text-destructive">{error}</p> : null}
    </div>
  );
}
