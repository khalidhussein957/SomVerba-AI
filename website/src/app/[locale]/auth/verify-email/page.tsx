import {useUiText} from "@/i18n/use-ui-text";
import { AuthShell } from "@/components/auth/auth-shell";
import { VerifyEmailForm } from "@/components/auth/verify-email-form";

export default function VerifyEmailPage() {
  const ui = useUiText();

  return (
    <AuthShell
      title={ui("Verify your email")}
      description={ui("Almost there. Enter the code we emailed you to finish signing up.")}
      alternateText={ui("Wrong email?")}
      alternateLabel={ui("Sign up again")}
      alternateHref="/auth/sign-up"
    >
      <VerifyEmailForm />
    </AuthShell>
  );
}
