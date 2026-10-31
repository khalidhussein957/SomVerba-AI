import {useUiText} from "@/i18n/use-ui-text";
import { AuthForm } from "@/components/auth/auth-form";
import { AuthShell } from "@/components/auth/auth-shell";

export default function SignUpPage() {
  const ui = useUiText();

  return (
    <AuthShell
      title={ui("Create your account")}
      description={ui("Start writing with an intelligent workspace designed around your voice.")}
      alternateText={ui("Already have an account?")}
      alternateLabel={ui("Sign in")}
      alternateHref="/auth/sign-in"
    >
      <AuthForm mode="sign-up" />
    </AuthShell>
  );
}
