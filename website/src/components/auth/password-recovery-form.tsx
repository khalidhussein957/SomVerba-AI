"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useAuthActions } from "@convex-dev/auth/react";
import { ArrowLeft, CheckCircle2, Eye, EyeOff, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { toast } from "sonner";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  type ForgotPasswordValues,
  type ResetPasswordValues,
} from "@/validations/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthField, authInputClass, PasswordStrength } from "@/components/auth/field";
import { toastFirstError } from "@/lib/form";

export function ForgotPasswordForm() {
  const router = useRouter();
  const { signIn } = useAuthActions();
  const [isLoading, setIsLoading] = useState(false);
  const form = useForm<ForgotPasswordValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = form.handleSubmit(async ({ email }) => {
    setIsLoading(true);
    try {
      await signIn("password", { email, flow: "reset" });
      toast.success("Check your inbox for the reset code.");
      router.push(`/auth/reset-password?email=${encodeURIComponent(email)}`);
    } catch {
      toast.error(
        "Could not send the reset code. Check the email address and try again.",
      );
    } finally {
      setIsLoading(false);
    }
  }, toastFirstError);

  return (
    <div className="space-y-6">
      <form className="space-y-4" onSubmit={onSubmit} noValidate>
        <AuthField
          label="Email address"
          error={form.formState.errors.email?.message}
        >
          <Input
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            className={authInputClass}
            {...form.register("email")}
          />
        </AuthField>
        <Button type="submit" className="w-full" disabled={isLoading}>
          {isLoading && <LoaderCircle className="size-4 animate-spin" />}
          Send reset code
        </Button>
      </form>
      <Link
        href="/auth/sign-in"
        className="flex items-center justify-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Back to sign in
      </Link>
    </div>
  );
}

export function ResetPasswordForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const emailFromUrl = searchParams.get("email") ?? "";
  const { signIn } = useAuthActions();
  const [isComplete, setIsComplete] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const form = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: {
      email: emailFromUrl,
      code: "",
      password: "",
      confirmPassword: "",
    },
  });
  const passwordValue = useWatch({ control: form.control, name: "password" });

  const onSubmit = form.handleSubmit(async ({ email, code, password }) => {
    setIsLoading(true);
    try {
      await signIn("password", {
        email,
        code,
        newPassword: password,
        flow: "reset-verification",
      });
      toast.success("Password updated. Signing you in.");
      setIsComplete(true);
      window.setTimeout(() => router.replace("/dashboard"), 1500);
    } catch {
      toast.error(
        "That code did not work. It may have expired. Try requesting a new one.",
      );
    } finally {
      setIsLoading(false);
    }
  }, toastFirstError);

  if (isComplete) {
    return (
      <div className="rounded-2xl border border-primary/20 bg-primary/5 p-6 text-center">
        <CheckCircle2 className="mx-auto size-10 text-primary" />
        <h3 className="mt-4 text-lg font-semibold text-foreground">
          Password updated
        </h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          You&apos;re now signed in. Redirecting to your workspace…
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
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
          label="Reset code"
          error={form.formState.errors.code?.message}
        >
          {(() => {
            const reg = form.register("code");
            return (
              <Input
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="8-digit code from your email"
                className={authInputClass}
                maxLength={8}
                pattern="[0-9]*"
                {...reg}
                onChange={(e) => {
                  const clean = e.target.value.replace(/\D/g, "").slice(0, 8);
                  if (clean !== e.target.value) {
                    e.target.value = clean;
                  }
                  void reg.onChange(e);
                }}
                onKeyDown={(e) => {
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
        <AuthField
          label="New password"
          error={form.formState.errors.password?.message}
        >
          <div className="relative">
            <Input
              type={showPassword ? "text" : "password"}
              autoComplete="new-password"
              {...form.register("password")}
              className={`${authInputClass} pe-10`}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? "Hide password" : "Show password"}
              className="absolute inset-y-0 end-0 flex items-center px-3 text-muted-foreground hover:text-foreground"
            >
              {showPassword ? (
                <EyeOff className="size-4" />
              ) : (
                <Eye className="size-4" />
              )}
            </button>
          </div>
          <PasswordStrength value={passwordValue ?? ""} />
        </AuthField>
        <AuthField
          label="Confirm new password"
          error={form.formState.errors.confirmPassword?.message}
        >
          <Input
            type={showPassword ? "text" : "password"}
            autoComplete="new-password"
            className={authInputClass}
            {...form.register("confirmPassword")}
          />
        </AuthField>
        <Button type="submit" className="w-full" disabled={isLoading}>
          {isLoading && <LoaderCircle className="size-4 animate-spin" />} Reset
          password
        </Button>
      </form>
      <Link
        href="/auth/forgot-password"
        className="flex items-center justify-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" /> Request a new code
      </Link>
    </div>
  );
}
