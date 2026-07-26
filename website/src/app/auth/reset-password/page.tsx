import { AuthShell } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/password-recovery-form";

export default function ResetPasswordPage() {
  return (
    <AuthShell
      title="Set a new password"
      description="Enter the code we emailed you and choose a strong password."
      alternateText="Remembered your password?"
      alternateLabel="Sign in"
      alternateHref="/auth/sign-in"
    >
      <ResetPasswordForm />
    </AuthShell>
  );
}
