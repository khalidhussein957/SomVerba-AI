"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { ArrowLeft, CheckCircle2, Eye, EyeOff, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  type ForgotPasswordValues,
  type ResetPasswordValues,
} from "@/validations/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthField, authInputClass, PasswordStrength } from "@/components/auth/field";

function FormField({
  label,
  error,
  type = "email",
  value,
  showStrength = false,
  ...props
}: React.InputHTMLAttributes<HTMLInputElement> & { label: string; error?: string; value?: string; showStrength?: boolean }) {
  const [showPassword, setShowPassword] = useState(false);
  const isPassword = type === "password";

  return (
    <AuthField label={label} error={error}>
      <div className={isPassword ? "relative" : undefined}>
        <Input {...props} type={isPassword && showPassword ? "text" : type} className={`${authInputClass}${isPassword ? " pe-10" : ""}`} />
        {isPassword && <button type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "Hide password" : "Show password"} className="absolute inset-y-0 end-0 flex items-center px-3 text-muted-foreground hover:text-foreground">{showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}</button>}
      </div>
      {showStrength && <PasswordStrength value={value ?? ""} />}
    </AuthField>
  );
}

export function ForgotPasswordForm() {
  const [isSent, setIsSent] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const form = useForm<ForgotPasswordValues>({ resolver: zodResolver(forgotPasswordSchema) });

  const onSubmit = async () => {
    setIsLoading(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    setIsLoading(false);
    setIsSent(true);
  };

  if (isSent) {
    return (
      <div className="rounded-2xl border border-[#dce8d2] bg-[#eef4e8] p-6 text-center">
        <CheckCircle2 className="mx-auto size-10 text-[#66855b]" />
        <h3 className="mt-4 text-lg font-semibold text-[#28452f]">Check your inbox</h3>
        <p className="mt-2 text-sm leading-6 text-[#55705a]">If an account exists for that email, we&apos;ll send instructions to reset the password.</p>
        <Link href="/auth/sign-in" className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-[#36543c] hover:underline">
          <ArrowLeft className="size-4" /> Back to sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <form className="space-y-4" onSubmit={form.handleSubmit(onSubmit)} noValidate>
        <FormField label="Email address" placeholder="you@example.com" {...form.register("email")} error={form.formState.errors.email?.message} />
        <Button type="submit" className="w-full" disabled={isLoading}>
          {isLoading && <LoaderCircle className="size-4 animate-spin" />} Send reset link
        </Button>
      </form>
      <Link href="/auth/sign-in" className="flex items-center justify-center gap-2 text-sm font-semibold text-[#6d766d] hover:text-[#21382c]">
        <ArrowLeft className="size-4" /> Back to sign in
      </Link>
    </div>
  );
}

export function ResetPasswordForm() {
  const [isComplete, setIsComplete] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const form = useForm<ResetPasswordValues>({ resolver: zodResolver(resetPasswordSchema) });
  const passwordValue = useWatch({ control: form.control, name: "password" });

  const onSubmit = async () => {
    setIsLoading(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    setIsLoading(false);
    setIsComplete(true);
  };

  if (isComplete) {
    return (
      <div className="rounded-2xl border border-[#dce8d2] bg-[#eef4e8] p-6 text-center">
        <CheckCircle2 className="mx-auto size-10 text-[#66855b]" />
        <h3 className="mt-4 text-lg font-semibold text-[#28452f]">Password updated</h3>
        <p className="mt-2 text-sm leading-6 text-[#55705a]">Your password has been reset successfully. You can now sign in.</p>
        <Link href="/auth/sign-in" className="mt-5 inline-flex items-center gap-2 text-sm font-semibold text-[#36543c] hover:underline">Continue to sign in</Link>
      </div>
    );
  }

  return (
    <form className="space-y-4" onSubmit={form.handleSubmit(onSubmit)} noValidate>
      <FormField label="New password" type="password" value={passwordValue} showStrength {...form.register("password")} error={form.formState.errors.password?.message} />
      <FormField label="Confirm new password" type="password" {...form.register("confirmPassword")} error={form.formState.errors.confirmPassword?.message} />
      <Button type="submit" className="w-full" disabled={isLoading}>
        {isLoading && <LoaderCircle className="size-4 animate-spin" />} Reset password
      </Button>
    </form>
  );
}
