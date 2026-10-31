import {useUiText} from "@/i18n/use-ui-text";
import { AuthShell } from "@/components/auth/auth-shell";
import { ForgotPasswordForm } from "@/components/auth/password-recovery-form";

export default function ForgotPasswordPage() {
  const ui = useUiText();

  return (
    <AuthShell
      title={ui("Forgot your password?")}
      description={ui("Enter your email and we'll help you get back into your SomVerba account.")}
      alternateText={ui("Remembered your password?")}
      alternateLabel={ui("Sign in")}
      alternateHref="/auth/sign-in"
    >
      <ForgotPasswordForm />
    </AuthShell>
  );
}
