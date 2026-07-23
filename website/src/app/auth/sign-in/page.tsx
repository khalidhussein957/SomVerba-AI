import { AuthForm } from "@/components/auth/auth-form";
import { AuthShell } from "@/components/auth/auth-shell";

export default function SignInPage() {
  return (
    <AuthShell
      title="Welcome back"
      description="Sign in to keep writing, refining, and building your next great idea."
      alternateText="New to SomVerba?"
      alternateLabel="Create an account"
      alternateHref="/auth/sign-up"
    >
      <AuthForm mode="sign-in" />
    </AuthShell>
  );
}
