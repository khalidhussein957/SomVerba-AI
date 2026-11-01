import type { FieldErrors, FieldValues } from "react-hook-form";
import { toast } from "sonner";

/**
 * Shows the first validation error as a toast. Pass this as the
 * second argument to `form.handleSubmit(...)` so users get one clear
 * message when submission is blocked, instead of the form growing
 * with inline error text.
 *
 * The field order in the returned errors object matches the field
 * declaration order in the Zod schema, so this reliably surfaces the
 * top-most invalid field first.
 */
export function toastFirstError<T extends FieldValues>(
  errors: FieldErrors<T>,
  translate: (text: string) => string = (text) => text,
) {
  const messages: string[] = [];
  const walk = (obj: unknown) => {
    if (!obj || typeof obj !== "object") return;
    for (const value of Object.values(obj as Record<string, unknown>)) {
      if (!value || typeof value !== "object") continue;
      const maybe = value as { message?: unknown };
      if (typeof maybe.message === "string") {
        messages.push(maybe.message);
      } else {
        walk(value);
      }
    }
  };
  walk(errors);
  if (messages.length > 0) {
    toast.error(translate(messages[0]));
  }
}

/**
 * Returns `value` only if it's a same-origin path ("/foo"), otherwise
 * `fallback`. Rejects protocol-relative ("//evil.com"), backslash
 * ("/\evil.com" — browsers treat "\" as "/"), and control characters
 * (browsers strip tabs/newlines, so "/\t/evil.com" becomes "//evil.com").
 */
export function safeRedirect(
  value: string | null | undefined,
  fallback = "/dashboard",
): string {
  if (!value || !value.startsWith("/") || /^\/\/|[\\\x00-\x1f]/.test(value)) {
    return fallback;
  }
  return value;
}
