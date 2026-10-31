"use client";


import {useUiText} from "@/i18n/use-ui-text";
import {stripLocale} from '@/i18n/paths';
import { zodResolver } from "@hookform/resolvers/zod";
import { useAppAuth } from "@/lib/postgres/session";
import { ArrowLeft, CheckCircle2, Eye, EyeOff, LoaderCircle } from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import {useRouter} from "@/i18n/navigation";
import {useSearchParams} from "next/navigation";
import { useState, useSyncExternalStore } from "react";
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
import {authAlternateUrl,authDestination,peekPendingPlan} from '@/lib/pending-plan';
import { toastFirstError } from "@/lib/form";

const subscribeToHydration=()=>()=>{};

export function ForgotPasswordForm() {
  const ui = useUiText();

  const hydrated=useSyncExternalStore(subscribeToHydration,()=>true,()=>false);
  const searchParams=useSearchParams();
  const router = useRouter();
  const { signIn } = useAppAuth();
  const [isLoading, setIsLoading] = useState(false);
  const form = useForm<ForgotPasswordValues>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: "" },
  });

  const onSubmit = form.handleSubmit(async ({ email }) => {
    setIsLoading(true);
    try {
      await signIn("password", { email, flow: "reset" });
      toast.success(ui("Check your inbox for the reset code."));
      const target=new URL(authAlternateUrl('/auth/reset-password',new URLSearchParams(searchParams)),window.location.origin);target.searchParams.set('email',email);router.push(target.pathname+target.search);
    } catch {
      toast.error(
        ui("Could not send the reset code. Check the email address and try again."),
      );
    } finally {
      setIsLoading(false);
    }
  }, errors=>toastFirstError(errors,ui));

  return (
    <fieldset disabled={!hydrated} className="space-y-6">
      <noscript><p>{ui("Enable JavaScript to securely submit this form.")}</p></noscript>
      <form className="space-y-4" onSubmit={onSubmit} noValidate>
        <AuthField
          label={ui("Email address")}
          error={form.formState.errors.email?.message}
        >
          <Input
            type="email"
            autoComplete="email"
            placeholder={ui("you@example.com")}
            className={authInputClass}
            {...form.register("email")}
          />
        </AuthField>
        <Button type="submit" className="w-full" disabled={isLoading}>
          {isLoading && <LoaderCircle className="size-4 animate-spin" />}
          {ui("Send reset code")}</Button>
      </form>
      <Link
        href={authAlternateUrl('/auth/sign-in',new URLSearchParams(searchParams))}
        className="flex items-center justify-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />{ui(" Back to sign in")}</Link>
    </fieldset>
  );
}

export function ResetPasswordForm() {
  const ui = useUiText();

  const hydrated=useSyncExternalStore(subscribeToHydration,()=>true,()=>false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const emailFromUrl = searchParams.get("email") ?? "";
  const { signIn } = useAppAuth();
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
      const destination=stripLocale(authDestination(new URLSearchParams(searchParams),peekPendingPlan()));
      await signIn("password", {
        email,
        code,
        newPassword: password,
        flow: "reset-verification",
      });
      toast.success(ui("Password updated. Signing you in."));
      setIsComplete(true);
      window.setTimeout(() => router.replace(destination), 1500);
    } catch {
      toast.error(
        ui("That code did not work. It may have expired. Try requesting a new one."),
      );
    } finally {
      setIsLoading(false);
    }
  }, errors=>toastFirstError(errors,ui));

  if (isComplete) {
    return (
      <div className="rounded-2xl border border-primary/20 bg-primary/5 p-6 text-center">
        <CheckCircle2 className="mx-auto size-10 text-primary" />
        <h3 className="mt-4 text-lg font-semibold text-foreground">
          {ui("Password updated")}</h3>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          {ui("You're now signed in. Redirecting to your workspace…")}</p>
      </div>
    );
  }

  return (
    <fieldset disabled={!hydrated} className="space-y-6">
      <noscript><p>{ui("Enable JavaScript to securely submit this form.")}</p></noscript>
      <form className="space-y-4" onSubmit={onSubmit} noValidate>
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
          label={ui("Reset code")}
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
          label={ui("New password")}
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
              aria-label={showPassword ? ui("Hide password") : ui("Show password")}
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
          label={ui("Confirm new password")}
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
          {isLoading && <LoaderCircle className="size-4 animate-spin" />}{ui(" Reset password")}</Button>
      </form>
      <Link
        href={authAlternateUrl('/auth/forgot-password',new URLSearchParams(searchParams))}
        className="flex items-center justify-center gap-2 text-sm font-semibold text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />{ui(" Request a new code")}</Link>
    </fieldset>
  );
}
