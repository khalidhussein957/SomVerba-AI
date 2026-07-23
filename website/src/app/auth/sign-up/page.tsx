import { AuthForm } from "@/components/auth/auth-form";
import { AuthShell } from "@/components/auth/auth-shell";

export default function SignUpPage() {
  return (
    <AuthShell
      title="Create your account"
      description="Start writing with an intelligent workspace designed around your voice."
      alternateText="Already have an account?"
      alternateLabel="Sign in"
      alternateHref="/auth/sign-in"
    >
      <AuthForm mode="sign-up" />
    </AuthShell>
  );
}
