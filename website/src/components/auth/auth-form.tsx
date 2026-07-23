"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Eye, EyeOff, Globe, LoaderCircle } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useForm, useWatch, type FieldErrors, type UseFormRegister } from "react-hook-form";
import { signInSchema, signUpSchema, type SignInValues, type SignUpValues } from "@/validations/auth";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Separator } from "@/components/ui/separator";
import { AuthField, authInputClass, PasswordStrength } from "@/components/auth/field";

type AuthMode = "sign-in" | "sign-up";
type FormValues = SignInValues | SignUpValues;

type AuthFormProps = {
  mode: AuthMode;
};

function Field({
  label,
  name,
  type = "text",
  register,
  errors,
}: {
  label: string;
  name: string;
  type?: string;
  register: UseFormRegister<FormValues>;
  errors: FieldErrors<FormValues>;
}) {
  const error = errors[name as keyof FormValues]?.message;

  return (
    <AuthField label={label} error={error ? String(error) : undefined}>
      <Input
        id={name}
        type={type}
        {...register(name as keyof FormValues)}
      />
    </AuthField>
  );
}

function PasswordField({ label, name, register, errors, value, showStrength = false }: { label: string; name: string; register: UseFormRegister<FormValues>; errors: FieldErrors<FormValues>; value?: string; showStrength?: boolean }) {
  const [showPassword, setShowPassword] = useState(false);
  const error = errors[name as keyof FormValues]?.message;

  return (
    <AuthField label={label} error={error ? String(error) : undefined}>
      <div className="relative">
        <Input type={showPassword ? "text" : "password"} autoComplete="new-password" {...register(name as keyof FormValues)} className={`${authInputClass} pe-10`} />
        <button type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? "Hide password" : "Show password"} className="absolute inset-y-0 end-0 flex items-center px-3 text-muted-foreground hover:text-foreground">
          {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
        </button>
      </div>
      {showStrength && <PasswordStrength value={value ?? ""} />}
    </AuthField>
  );
}

export function AuthForm({ mode }: AuthFormProps) {
  const isSignUp = mode === "sign-up";
  const [message, setMessage] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const schema = isSignUp ? signUpSchema : signInSchema;
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: isSignUp ? { name: "", email: "", password: "", confirmPassword: "" } : { email: "", password: "" },
  });
  const passwordValue = useWatch({ control: form.control, name: "password" });

  const onSubmit = async () => {
    setMessage("");
    setIsLoading(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    setIsLoading(false);
    setMessage("Authentication is ready for provider configuration. Your form passed validation.");
  };

  const onSocialLogin = (provider: "Google" | "GitHub") => {
    setMessage(`${provider} sign-in will connect after the Convex OAuth providers are configured.`);
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3">
        <Button type="button" variant="outline" className="h-10" onClick={() => onSocialLogin("Google")}>
          <Globe className="size-4" /> Google
        </Button>
        <Button type="button" variant="outline" className="h-10" onClick={() => onSocialLogin("GitHub")}>
          <span className="grid size-4 place-items-center text-xs font-bold">GH</span> GitHub
        </Button>
      </div>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <Separator className="flex-1" /> or continue with email <Separator className="flex-1" />
      </div>

      <form className="space-y-4" onSubmit={form.handleSubmit(onSubmit)} noValidate>
        {isSignUp && <Field label="Full name" name="name" register={form.register as UseFormRegister<FormValues>} errors={form.formState.errors} />}
        <Field label="Email address" name="email" type="email" register={form.register as UseFormRegister<FormValues>} errors={form.formState.errors} />
        <PasswordField label="Password" name="password" register={form.register as UseFormRegister<FormValues>} errors={form.formState.errors} value={passwordValue} showStrength={isSignUp} />
        {!isSignUp && (
          <div className="-mt-1 text-right">
            <Link href="/auth/forgot-password" className="text-xs font-semibold text-[#80966f] hover:text-[#21382c] hover:underline">
              Forgot password?
            </Link>
          </div>
        )}
        {isSignUp && <PasswordField label="Confirm password" name="confirmPassword" register={form.register as UseFormRegister<FormValues>} errors={form.formState.errors} />}
        <Button type="submit" className="w-full" disabled={isLoading}>
          {isLoading && <LoaderCircle className="size-4 animate-spin" />}
          {isSignUp ? "Create account" : "Sign in"}
        </Button>
      </form>

      {message && <p role="status" className="rounded-xl bg-[#eef4e8] px-4 py-3 text-center text-sm text-[#426044]">{message}</p>}
      <p className="text-center text-xs leading-5 text-[#9a9e98]">By continuing, you agree to our Terms of Service and Privacy Policy.</p>
    </div>
  );
}
