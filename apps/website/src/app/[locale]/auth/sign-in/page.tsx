import {useUiText} from "@/i18n/use-ui-text";
import { AuthForm } from "@/components/auth/auth-form";
import { AuthShell } from "@/components/auth/auth-shell";

export default function SignInPage() {
  const ui = useUiText();

  return (
    <AuthShell
      title={ui("Welcome back")}
      alternateText={ui("New to SomVerba?")}
      alternateLabel={ui("Create an account")}
      alternateHref="/auth/sign-up"
    >
      <AuthForm mode="sign-in" />
    </AuthShell>
  );
}
