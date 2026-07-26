import { AuthShell } from "@/components/auth/auth-shell";
import { VerifyEmailForm } from "@/components/auth/verify-email-form";

export default function VerifyEmailPage() {
  return (
    <AuthShell
      title="Verify your email"
      description="Almost there. Enter the code we emailed you to finish signing up."
      alternateText="Wrong email?"
      alternateLabel="Sign up again"
      alternateHref="/auth/sign-up"
    >
      <VerifyEmailForm />
    </AuthShell>
  );
}
