"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useAuthActions } from "@convex-dev/auth/react";
import { ArrowLeft, CheckCircle2, LoaderCircle, Mail } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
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

export function VerifyEmailForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const emailFromUrl = searchParams.get("email") ?? "";
  const redirectTo = searchParams.get("redirect") ?? "/dashboard";
  const { signIn } = useAuthActions();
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

  const onSubmit = form.handleSubmit(async ({ email, code }) => {
    setIsLoading(true);
    try {
      await signIn("password", {
        email,
        code,
        flow: "email-verification",
      });
      toast.success("Email verified. Signing you in.");
      setIsComplete(true);
      window.setTimeout(() => {
        const safe =
          redirectTo.startsWith("/") && !redirectTo.startsWith("//")
            ? redirectTo
            : "/dashboard";
        router.replace(safe);
      }, 1200);
    } catch (err) {
      console.error("verify email error:", err);
      const raw =
        err instanceof Error ? err.message : "Unknown error, please try again.";
      const lower = raw.toLowerCase();
      if (lower.includes("invalid") || lower.includes("code")) {
        toast.error(
          "That code did not work. It may have expired, or the digits are wrong.",
        );
      } else {
        toast.error(`Could not verify email: ${raw}`);
      }
    } finally {
      setIsLoading(false);
    }
  }, toastFirstError);

  const resendCode = async () => {
    const email = form.getValues("email");
    if (!email) {
      toast.error("Enter your email first.");
      return;
    }
    setResending(true);
    try {
      // Re-issuing the signUp flow re-sends the verification email for the
      // pending account. Convex Auth returns { signingIn: false } here.
      // We ignore the response; a fresh code is emailed regardless.
      await signIn("resend-otp-email-verification", { email });
      toast.success("A new code is on the way.");
    } catch (err) {
      console.error("resend verify code error:", err);
      toast.error("Could not resend the code. Try again in a moment.");
    } finally {
      setResending(false);
    }
  };

  if (isComplete) {
    return (
      <div className="rounded-2xl border border-primary/20 bg-primary/5 p-6 text-center">
        <CheckCircle2 className="mx-auto size-10 text-primary" />
        <h3 className="mt-4 text-lg font-semibold text-foreground">
          Email verified
        </h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          Welcome to SomVerba. Redirecting to your workspace.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-muted/40 p-4 text-sm text-muted-foreground">
        <div className="flex items-start gap-3">
          <Mail className="mt-0.5 size-5 flex-none text-primary" />
          <div>
            We sent a 6-digit verification code to{" "}
            <span className="font-semibold text-foreground">
              {emailFromUrl || "your email"}
            </span>
            . Enter it below to finish creating your account.
          </div>
        </div>
      </div>

      <form className="space-y-4" onSubmit={onSubmit} noValidate>
        <AuthField
          label="Email address"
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
          label="Verification code"
          error={form.formState.errors.code?.message}
        >
          {(() => {
            const reg = form.register("code");
            return (
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="6-digit code from your email"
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
          Verify and continue
        </Button>
      </form>

      <div className="flex items-center justify-between text-sm">
        <Link
          href="/auth/sign-in"
          className="flex items-center gap-1.5 font-medium text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" /> Back to sign in
        </Link>
        <button
          type="button"
          onClick={resendCode}
          disabled={resending}
          className="font-semibold text-primary hover:underline disabled:opacity-60"
        >
          {resending ? "Sending…" : "Resend code"}
        </button>
      </div>
    </div>
  );
}
