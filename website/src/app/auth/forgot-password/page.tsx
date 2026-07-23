import { AuthShell } from "@/components/auth/auth-shell";
import { ForgotPasswordForm } from "@/components/auth/password-recovery-form";

export default function ForgotPasswordPage() {
  return (
    <AuthShell
      title="Forgot your password?"
      description="Enter your email and we&apos;ll help you get back into your SomVerba account."
      alternateText="Remembered your password?"
      alternateLabel="Sign in"
      alternateHref="/auth/sign-in"
    >
      <ForgotPasswordForm />
    </AuthShell>
  );
}
