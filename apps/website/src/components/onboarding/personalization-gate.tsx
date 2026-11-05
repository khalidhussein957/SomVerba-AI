"use client";
import {useEffect, type ReactNode} from "react";
import {Loader2} from "lucide-react";
import {usePostgresSession} from "@/lib/postgres/session";
import {Button} from "@/components/ui/button";
import {useAccountQuery} from "@/lib/postgres/account-client";
import {usePathname, useRouter} from "@/i18n/navigation";
import {useSearchParams} from "next/navigation";
import {useUiText} from "@/i18n/use-ui-text";
import type {Personalization} from "@somverba/shared/personalization";

export function PersonalizationGate({children}: {children: ReactNode}) {
  const session = usePostgresSession();
  const missingSession = session.isSuccess && !session.data?.user.emailVerified;
  const profile = useAccountQuery<Personalization | null>("writing", {throwOnError: false});
  const router = useRouter(), path = usePathname(), search = useSearchParams(), ui = useUiText();
  const next = path + (search.size ? `?${search.toString()}` : "");
  const pending = profile.data?.onboardingStatus === "pending";
  useEffect(() => {if (missingSession) router.replace(`/auth/sign-in?${new URLSearchParams({redirect: next})}`);}, [missingSession, next, router]);
  useEffect(() => {if (pending && !missingSession) router.replace(`/onboarding?${new URLSearchParams({next})}`);}, [pending, missingSession, next, router]);
  if (session.isError) return <div role="alert" className="p-8"><p>{ui("Could not check your session. Please try again.")}</p><Button variant="outline" className="min-h-11" onClick={() => void session.refetch()}>{ui("Try again")}</Button></div>;
  if (missingSession || (!profile.isError && profile.data === undefined) || pending) return (
    <div role="status" className="flex min-h-dvh flex-col items-center justify-center gap-3 p-8 text-center">
      <Loader2 aria-hidden="true" className="size-8 text-primary motion-safe:animate-spin" />
      <p className="text-sm text-muted-foreground">{ui("Loading your workspace…")}</p>
    </div>
  );
  // Optional personalization must not lock existing users out during an API outage.
  return children;
}
