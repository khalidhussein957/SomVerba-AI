"use client";


import {stripLocale,localePath,type Locale} from "@/i18n/paths";
import {useLocale} from "next-intl";
import {useUiText} from "@/i18n/use-ui-text";
import { request } from "@/lib/postgres/client";
import { zodResolver } from "@hookform/resolvers/zod";
import { useAppAuth } from "@/lib/postgres/session";

import { Eye, EyeOff, LoaderCircle } from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import {useRouter} from "@/i18n/navigation";
import {useSearchParams} from "next/navigation";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  Controller,
  useForm,
  useWatch,
  type FieldErrors,
  type UseFormRegister,
} from "react-hook-form";
import { toast } from "sonner";
import {
  AuthField,
  authInputClass,
  PasswordStrength,
} from "@/components/auth/field";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PhoneInput } from "@/components/ui/phone-input";
import { Separator } from "@/components/ui/separator";
import { getCountry } from "@/lib/countries";
import { toastFirstError } from "@/lib/form";
import {
  readPendingPlanFromQuery,
  stashPendingPlan,
  authDestination,
  peekPendingPlan,
  takePendingPlan,
  authAlternateUrl,
} from "@/lib/pending-plan";
import {
  signInSchema,
  signUpSchema,
  type SignInValues,
  type SignUpValues,
} from "@/validations/auth";
import { errorMessage } from "@/lib/utils";

const DEFAULT_REDIRECT = "/dashboard";
const subscribeToHydration=()=>()=>{};

type AuthMode = "sign-in" | "sign-up";
type FormValues = SignInValues | SignUpValues;

type AuthFormProps = {
  mode: AuthMode;
};

function Field({
  label,
  name,
  type = "text",
  autoComplete,
  register,
  errors,
}: {
  label: string;
  name: string;
  type?: string;
  autoComplete?: string;
  register: UseFormRegister<FormValues>;
  errors: FieldErrors<FormValues>;
}) {
  const error = errors[name as keyof FormValues]?.message;
  return (
    <AuthField label={label} error={error ? String(error) : undefined}>
      <Input
        id={name}
        type={type}
        autoComplete={autoComplete}
        {...register(name as keyof FormValues)}
      />
    </AuthField>
  );
}

function PasswordField({
  label,
  name,
  register,
  errors,
  value,
  showStrength = false,
  autoComplete,
}: {
  label: string;
  name: string;
  register: UseFormRegister<FormValues>;
  errors: FieldErrors<FormValues>;
  value?: string;
  showStrength?: boolean;
  autoComplete?: string;
}) {
  const ui = useUiText();

  const [showPassword, setShowPassword] = useState(false);
  const error = errors[name as keyof FormValues]?.message;
  return (
    <AuthField label={label} error={error ? String(error) : undefined}>
      <div className="relative">
        <Input
          type={showPassword ? "text" : "password"}
          // Explicit name: the wrapping <label> also holds the
          // show/hide button, which would otherwise join the name.
          aria-label={label}
          autoComplete={autoComplete}
          {...register(name as keyof FormValues)}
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
      {showStrength && <PasswordStrength value={value ?? ""} />}
    </AuthField>
  );
}

export function AuthForm({ mode }: AuthFormProps) {
  const ui = useUiText();

  // SSR controls must not accept edits before React Hook Form attaches them.
  const hydrated=useSyncExternalStore(subscribeToHydration,()=>true,()=>false);
  const router = useRouter();
  const searchParams = useSearchParams();
  // Memoize the parsed plan so we don't re-parse on every render.
  const pendingFromQuery = useMemo(
    () => readPendingPlanFromQuery(searchParams),
    [searchParams],
  );
  // Stash the plan intent into sessionStorage via an effect so we
  // don't mutate storage during render (React 19 double-render in
  // strict mode would otherwise fire the write twice on mount).
  useEffect(() => {
    if(searchParams.get('plan')==='free')takePendingPlan();
    else if (pendingFromQuery !== null) {
      stashPendingPlan(pendingFromQuery);
    }
  }, [pendingFromQuery,searchParams]);
  const locale=useLocale() as Locale;
  const destination=()=>stripLocale(authDestination(new URLSearchParams(searchParams),peekPendingPlan()));
  const { signIn } = useAppAuth();

  const isSignUp = mode === "sign-up";
  const [isLoading, setIsLoading] = useState(false);
  const [oauthLoading, setOauthLoading] = useState<"google" | "github" | null>(
    null,
  );
  const schema = isSignUp ? signUpSchema : signInSchema;
  const form = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: isSignUp
      ? {
          name: "",
          email: "",
          phoneCountry: "SO",
          phoneNumber: "",
          password: "",
        }
      : { email: "", password: "" },
  });
  const passwordValue = useWatch({ control: form.control, name: "password" });

  const onSubmit = form.handleSubmit(async (values) => {
    const redirectTo=destination();
    setIsLoading(true);
    try {
      const params: Record<string, string> = {
        email: values.email,
        password: values.password,
        flow: isSignUp ? "signUp" : "signIn",
      };
      if (isSignUp && "name" in values) {
        params.name = values.name;
      }

      if (isSignUp && "phoneNumber" in values && "phoneCountry" in values) {
        const country = getCountry(values.phoneCountry);
        if (!country) {
          toast.error(ui("Select a valid country."));
          setIsLoading(false);
          return;
        }
        const phone = `${country.dial}${values.phoneNumber}`;
        // Uniqueness is enforced server-side at sign-up (see
        // server/postgres/auth.ts); the error is mapped in the catch below.
        params.phone = phone;
      }

      const result = await signIn("password", params);

      // If authentication requires email verification, they need
      // to complete a verification step (the Password provider sends an
      // OTP email whenever the account isn't verified yet — same code
      // path for a fresh signup AND for a signin with an unverified
      // account).
      if (!result.signingIn && !result.redirect) {
        const q = new URLSearchParams({
          email: values.email,
          redirect: redirectTo,
        });
        toast.info(
          isSignUp
            ? "Check your email for the verification code to finish signing up."
            : "Your email isn't verified yet. Check your inbox for the code.",
        );
        router.replace(`/auth/verify-email?${q.toString()}`);
        return;
      }

      if (isSignUp) {
        toast.success(ui("Welcome to SomVerba!"));
      } else {
        toast.success(ui("Signed in."));
      }

      // If the user is an admin, land them on /admin instead of the
      // generic dashboard so they don't have to fish for the link.
      // Query runs against the freshly authenticated session.
      try {
        const {isAdmin} = await request<{isAdmin:boolean}>("admin/access");
        router.replace(isAdmin && redirectTo===DEFAULT_REDIRECT ? "/admin" : redirectTo);
      } catch {
        router.replace(redirectTo);
      }
    } catch (err) {
      const raw =
        errorMessage(err, "Unknown error, please try again.");
      const message = raw.toLowerCase();
      let friendly: string;
      if (isSignUp && message.includes("phone number is already in use")) {
        form.setError("phoneNumber", {
          message: "This phone number is already in use.",
        });
        friendly = "That phone number is already in use.";
      } else if (
        message.includes("already") ||
        message.includes("account exists")
      ) {
        friendly = "An account with that email already exists. Try signing in.";
      } else if (
        !isSignUp &&
        (message.includes("invalid") || message.includes("credentials"))
      ) {
        friendly = "Wrong email or password.";
      } else if (isSignUp) {
        friendly = `Could not create your account: ${raw}`;
      } else {
        friendly = `Could not sign in: ${raw}`;
      }
      console.error("auth error:", err);
      toast.error(ui(friendly));
    } finally {
      setIsLoading(false);
    }
  }, errors=>toastFirstError(errors,ui));

  const onSocialLogin = async (provider: "google" | "github") => {
    setOauthLoading(provider);
    try {
      await signIn(provider, { redirectTo:localePath(destination(),locale) });
    } catch {
      toast.error(`Could not start ${provider} sign-in.`);
      setOauthLoading(null);
    }
  };

  return (
    <fieldset disabled={!hydrated} className="space-y-6">
      <div className="grid grid-cols-2 gap-3">
        <Button
          type="button"
          variant="outline"
          className="h-10"
          onClick={() => onSocialLogin("google")}
          disabled={oauthLoading !== null || isLoading}
        >
          {oauthLoading === "google" ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : (
            <GoogleIcon />
          )}
          {ui("Google")}</Button>
        <Button
          type="button"
          variant="outline"
          className="h-10"
          onClick={() => onSocialLogin("github")}
          disabled={oauthLoading !== null || isLoading}
        >
          {oauthLoading === "github" ? (
            <LoaderCircle className="size-4 animate-spin" />
          ) : (
            <GitHubIcon />
          )}
          {ui("GitHub")}</Button>
      </div>

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <Separator className="flex-1" />{ui(" or continue with email")}<Separator className="flex-1" />
      </div>

      <form className="space-y-4" onSubmit={onSubmit} noValidate>
        {isSignUp && (
          <Field
            label={ui("Full name")}
            name="name"
            autoComplete="name"
            register={form.register as UseFormRegister<FormValues>}
            errors={form.formState.errors}
          />
        )}
        <Field
          label={ui("Email address")}
          name="email"
          type="email"
          autoComplete="email"
          register={form.register as UseFormRegister<FormValues>}
          errors={form.formState.errors}
        />

        {isSignUp && (
          <Controller
            control={form.control}
            name={"phoneCountry" as keyof FormValues}
            render={({ field: countryField }) => (
              <Controller
                control={form.control}
                name={"phoneNumber" as keyof FormValues}
                render={({ field: numberField }) => {
                  const errors = form.formState.errors as FieldErrors<SignUpValues>;
                  const err =
                    errors.phoneNumber?.message ??
                    errors.phoneCountry?.message;
                  return (
                    <AuthField
                      label={ui("Phone number")}
                      error={err ? String(err) : undefined}
                    >
                      <PhoneInput
                        country={(countryField.value as string) ?? "SO"}
                        onCountryChange={(iso) => countryField.onChange(iso)}
                        number={(numberField.value as string) ?? ""}
                        onNumberChange={(digits) => numberField.onChange(digits)}
                        onBlur={numberField.onBlur}
                        invalid={!!err}
                      />
                    </AuthField>
                  );
                }}
              />
            )}
          />
        )}

        <PasswordField
          label={ui("Password")}
          name="password"
          autoComplete={isSignUp ? "new-password" : "current-password"}
          register={form.register as UseFormRegister<FormValues>}
          errors={form.formState.errors}
          value={passwordValue}
          showStrength={isSignUp}
        />
        {!isSignUp && (
          <div className="-mt-1 text-right">
            <Link
              href={authAlternateUrl('/auth/forgot-password',new URLSearchParams(searchParams))}
              className="text-xs font-semibold text-primary hover:underline"
            >
              {ui("Forgot password?")}</Link>
          </div>
        )}
        <Button type="submit" className="w-full" disabled={isLoading}>
          {isLoading && <LoaderCircle className="size-4 animate-spin" />}
          {isSignUp ? ui("Create account") : ui("Sign in")}
        </Button>
      </form>

      <p className="text-center text-xs leading-5 text-muted-foreground">
        {ui("By continuing, you agree to our ")}<Link href="/terms" className="underline underline-offset-4 focus-visible:outline-2">{ui("Terms of Service")}</Link>{ui(" and ")}<Link href="/privacy" className="underline underline-offset-4 focus-visible:outline-2">{ui("Privacy Policy")}</Link>.
      </p>
    </fieldset>
  );
}

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
      <path
        fill="#EA4335"
        d="M12 10.2v3.9h5.5c-.24 1.3-1.7 3.8-5.5 3.8a6 6 0 1 1 0-12c1.9 0 3.2.8 3.9 1.5l2.6-2.6C16.9 3.2 14.7 2.2 12 2.2A9.8 9.8 0 1 0 21.8 12c0-.7-.1-1.2-.2-1.8H12z"
      />
    </svg>
  );
}

function GitHubIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
      <path
        fill="currentColor"
        d="M12 .3a12 12 0 0 0-3.8 23.4c.6.1.8-.3.8-.6v-2c-3.3.7-4-1.6-4-1.6-.6-1.4-1.4-1.8-1.4-1.8-1.1-.8.1-.8.1-.8 1.2.1 1.9 1.2 1.9 1.2 1 1.8 2.8 1.3 3.5 1 .1-.8.4-1.3.8-1.6-2.7-.3-5.5-1.3-5.5-6 0-1.3.5-2.4 1.2-3.2-.1-.3-.5-1.5.1-3.2 0 0 1-.3 3.3 1.2a11.5 11.5 0 0 1 6 0c2.3-1.5 3.3-1.2 3.3-1.2.6 1.7.2 2.9.1 3.2.7.8 1.2 1.9 1.2 3.2 0 4.7-2.8 5.7-5.5 6 .4.4.8 1.1.8 2.2v3.3c0 .3.2.7.8.6A12 12 0 0 0 12 .3z"
      />
    </svg>
  );
}
