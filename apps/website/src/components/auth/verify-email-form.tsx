"use client";


import {useUiText} from "@/i18n/use-ui-text";
import {stripLocale} from '@/i18n/paths';
import { zodResolver } from "@hookform/resolvers/zod";
import { useAppAuth } from "@/lib/postgres/session";
import { ArrowLeft, CheckCircle2, LoaderCircle, Mail } from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import {useRouter} from "@/i18n/navigation";
import {useSearchParams} from "next/navigation";
import { useRef, useState, useSyncExternalStore } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { AuthField, authInputClass } from "@/components/auth/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toastFirstError } from "@/lib/form";
import {
  verifyEmailSchema,
  type VerifyEmailValues,
} from "@/validations/auth";
import {authAlternateUrl, authDestination, peekPendingPlan} from '@/lib/pending-plan';
import { errorMessage } from "@/lib/utils";

const subscribeToHydration=()=>()=>{};

export function VerifyEmailForm() {
  const ui = useUiText();

  const hydrated=useSyncExternalStore(subscribeToHydration,()=>true,()=>false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const emailFromUrl = searchParams.get("email") ?? "";
  const redirectTo = stripLocale(authDestination(new URLSearchParams(searchParams), peekPendingPlan()));
  const { signIn } = useAppAuth();
  const operation = useRef(false);
  const [isLoading, setIsLoading] = useState(false);
  const [resending, setResending] = useState(false);
  const [isComplete, setIsComplete] = useState(false);

  const form = useForm<VerifyEmailValues>({
    resolver: zodResolver(verifyEmailSchema),
    defaultValues: {
      email: emailFromUrl,
      code: "",
    },
  });

  const onSubmit = async ({ email, code }: VerifyEmailValues) => {
    if (operation.current) return;
    operation.current = true;
    setIsLoading(true);
    try {
      await signIn("password", {
        email,
        code,
        flow: "email-verification",
      });
      toast.success(ui("Email verified. Signing you in."));
      setIsComplete(true);
      router.replace(redirectTo);
    } catch (err) {
      console.error("verify email error:", err);
      const raw =
        errorMessage(err, "Unknown error, please try again.");
      const lower = raw.toLowerCase();
      if (lower.includes("invalid") || lower.includes("code")) {
        toast.error(
          ui("That code did not work. It may have expired, or the digits are wrong."),
        );
      } else {
        toast.error(ui("Could not verify email. Please try again."));
      }
    } finally {
      operation.current = false;
      setIsLoading(false);
    }
  };

  const resendCode = async () => {
    if (operation.current) return;
    const email = form.getValues("email");
    if (!email) {
      toast.error(ui("Enter your email first."));
      return;
    }
    operation.current = true;
    setResending(true);
    try {
      // The resend flow requests a new verification email for the
      // pending account. Authentication completes after code verification.
      // We ignore the response; a fresh code is emailed regardless.
      await signIn("password", { email,flow:'resend' });
      toast.success(ui("A new code is on the way."));
    } catch (err) {
      console.error("resend verify code error:", err);
      toast.error(ui("Could not resend the code. Try again in a moment."));
    } finally {
      operation.current = false;
      setResending(false);
    }
  };

  if (isComplete) {
    return (
      <div className="rounded-2xl border border-primary/20 bg-primary/5 p-6 text-center">
        <CheckCircle2 className="mx-auto size-10 text-primary" />
        <h3 className="mt-4 text-lg font-semibold text-foreground">
          {ui("Email verified")}</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {ui("Welcome to SomVerba. Redirecting to your workspace.")}</p>
      </div>
    );
  }

  return (
    <fieldset disabled={!hydrated || isLoading || resending} className="space-y-6">
      <noscript><p>{ui("Enable JavaScript to securely submit this form.")}</p></noscript>
      <div className="rounded-2xl border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
        <div className="flex items-start gap-3">
          <Mail className="mt-0.5 size-5 flex-none text-primary" />
          <div>
            {ui("We sent a 6-digit verification code to")}{" "}
            <span className="font-semibold text-foreground">
              {emailFromUrl || "your email"}
            </span>
            {ui(". Enter it below to finish creating your account.")}</div>
        </div>
      </div>

      <form className="space-y-4" onSubmit={event => {void form.handleSubmit(onSubmit, errors => toastFirstError(errors, ui))(event);}} noValidate>
        <AuthField
          label={ui("Email address")}
          error={form.formState.errors.email?.message}
        >
          <Input
            type="email"
            autoComplete="email"
            className={authInputClass}
            {...form.register("email")}
          />
        </AuthField>

        <AuthField
          label={ui("Verification code")}
          error={form.formState.errors.code?.message}
        >
          {(() => {
            const reg = form.register("code");
            return (
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder={ui("6-digit code from your email")}
                className={authInputClass}
                maxLength={6}
                pattern="[0-9]*"
                {...reg}
                onChange={(e) => {
                  const clean = e.target.value.replace(/\D/g, "").slice(0, 6);
                  if (clean !== e.target.value) {
                    e.target.value = clean;
                  }
                  void reg.onChange(e);
                }}
                onKeyDown={(e) => {
                  // Block letter shortcuts (a-z, punctuation) that the
                  // filter would swallow anyway; keeps the caret happy.
                  if (
                    e.key.length === 1 &&
                    !/\d/.test(e.key) &&
                    !e.ctrlKey &&
                    !e.metaKey
                  ) {
                    e.preventDefault();
                  }
                }}
              />
            );
          })()}
        </AuthField>

        <Button type="submit" className="w-full" disabled={isLoading}>
          {isLoading && <LoaderCircle className="size-4 animate-spin" />}
          {ui("Verify and continue")}</Button>
      </form>

      <div className="flex items-center justify-between text-sm">
        <Link
          href={authAlternateUrl('/auth/sign-in',new URLSearchParams(searchParams))}
          className="flex items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />{ui(" Back to sign in")}</Link>
        <button
          type="button"
          onClick={resendCode}
          disabled={resending}
          className="font-semibold text-primary hover:underline disabled:opacity-60"
        >
          {resending ? ui("Sending…") : ui("Resend code")}
        </button>
      </div>
    </fieldset>
  );
}
