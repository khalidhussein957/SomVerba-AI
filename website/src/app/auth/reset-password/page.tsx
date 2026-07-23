import { AuthShell } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/password-recovery-form";

export default function ResetPasswordPage() {
  return (
    <AuthShell
      title="Set a new password"
      description="Choose a strong password to secure your SomVerba account."
      alternateText="Need a new reset link?"
      alternateLabel="Recover your account"
      alternateHref="/auth/forgot-password"
    >
      <ResetPasswordForm />
    </AuthShell>
  );
}
