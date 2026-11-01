import {useUiText} from "@/i18n/use-ui-text";
import { AuthShell } from "@/components/auth/auth-shell";
import { ResetPasswordForm } from "@/components/auth/password-recovery-form";

export default function ResetPasswordPage() {
  const ui = useUiText();

  return (
    <AuthShell
      title={ui("Set a new password")}
      description={ui("Enter the code we emailed you and choose a strong password.")}
      alternateText={ui("Remembered your password?")}
      alternateLabel={ui("Sign in")}
      alternateHref="/auth/sign-in"
    >
      <ResetPasswordForm />
    </AuthShell>
  );
}
