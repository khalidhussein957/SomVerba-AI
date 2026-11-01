import {headers} from "next/headers";
import {localizedRedirect} from "@/i18n/server";
import {serverSession} from "@/server/postgres/server-session";
import {PersonalizationWizard} from "@/components/onboarding/personalization-wizard";

export default async function OnboardingPage() {
  const incoming = await headers();
  const session = await serverSession(incoming);
  if (!session?.user.emailVerified) {
    const destination = `/onboarding${incoming.get("x-somverba-search") ?? ""}`;
    await localizedRedirect(`/auth/sign-in?${new URLSearchParams({redirect: destination})}`);
  }
  return <PersonalizationWizard/>;
}
