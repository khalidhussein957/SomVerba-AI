"use client";


import {useUiText} from "@/i18n/use-ui-text";
import { usePostgresSession } from "@/lib/postgres/session";
import { request } from "@/lib/postgres/client";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, Copy, LoaderCircle, Puzzle } from "lucide-react";
import {Link as Link} from "@/i18n/navigation";
import {useSearchParams} from "next/navigation";
import { Suspense, useCallback, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorMessage } from "@/lib/utils";

type ChromeRuntime = {
  sendMessage?: (
    id: string,
    message: unknown,
    responseCallback?: (response: unknown) => void,
  ) => void;
};

function getChromeRuntime(): ChromeRuntime | null {
  if (typeof window === "undefined") return null;
  const anyWindow = window as unknown as { chrome?: { runtime?: ChromeRuntime } };
  return anyWindow.chrome?.runtime ?? null;
}

// Only these extension IDs may receive a token. Anything else in ?ext=
// could be a malicious extension trying to phish a session token.
const ALLOWED_EXTENSION_IDS = (process.env.NEXT_PUBLIC_EXTENSION_IDS ?? "")
  .split(",")
  .map((id) => id.trim())
  .filter(Boolean);

export default function ExtensionConnectPage() {
  const ui = useUiText();
return <Suspense fallback={<p>{ui("Loading extension connection…")}</p>}><ExtensionConnect /></Suspense>;}
function ExtensionConnect() {
  const ui = useUiText();

  const searchParams = useSearchParams();
  const isWord = searchParams.get("client") === "word";
  // Word uses manual code transfer, never Chrome extension messaging.
  const extensionId = isWord ? null : searchParams.get("ext") || null;
  const extensionAllowed =
    extensionId === null || ALLOWED_EXTENSION_IDS.includes(extensionId);
  const returnTo = searchParams.get("returnTo");
  const session = usePostgresSession();
  const isAuthenticated=!!session.data?.user.emailVerified,isLoading=session.isPending;
  const mint = useMutation({mutationFn:()=>request<{code:string}>("extension/mint",{extensionId})});
  const mintToken=mint.mutateAsync;
  const [state, setState] = useState<
    | { kind: "idle" }
    | { kind: "minting" }
    | { kind: "handoff-sent" }
    | { kind: "copy-only"; token: string }
  >({ kind: "idle" });

  const startHandoff = useCallback(async () => {
    setState({ kind: "minting" });
    try {
      const { code: token } = await mintToken();
      const runtime = getChromeRuntime();
      if (extensionId && runtime?.sendMessage) {
        try {
          await new Promise<void>((resolve, reject) => {
            const timeout = window.setTimeout(
              () => reject(new Error("Extension did not respond")),
              4000,
            );
            runtime.sendMessage!(
              extensionId,
              { type: "somverba/set-code", code: token },
              (response: unknown) => {
                window.clearTimeout(timeout);
                if (response && (response as { ok?: boolean }).ok) resolve();
                else reject(new Error("Extension rejected the handoff"));
              },
            );
          });
          setState({ kind: "handoff-sent" });
          toast.success("Extension connected.");
          return;
        } catch {
          // fall through to copy-only
        }
      }
      setState({ kind: "copy-only", token });
    } catch (err) {
      toast.error(
        errorMessage(err, "Could not create token."),
      );
      setState({ kind: "idle" });
    }
  }, [extensionId, mintToken]);

  if (!extensionAllowed) {
    return (
      <Shell>
        <Puzzle className="mx-auto size-10 text-destructive" />
        <h1 className="mt-6 text-2xl font-semibold">{ui("Unknown extension")}</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {ui("This link was opened by an extension that isn't the official SomVerba extension, so we won't connect it to your account. Install SomVerba from the official store and try again.")}</p>
      </Shell>
    );
  }

  if (isLoading) {
    return (
      <Shell>
        <LoaderCircle className="mx-auto size-8 animate-spin text-primary" />
      </Shell>
    );
  }

  if (!isAuthenticated) {
    const params=new URLSearchParams();
    if(isWord)params.set("client","word");
    if(extensionId)params.set("ext",extensionId);
    if(returnTo)params.set("returnTo",returnTo);
    const next=encodeURIComponent(`/extension/connect${params.size?`?${params}`:""}`);
    return (
      <Shell>
        <Puzzle className="mx-auto size-10 text-primary" />
        <h1 className="mt-6 text-2xl font-semibold">
          {ui(isWord ? "Connect SomVerba to Word" : "Connect the SomVerba extension")}</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {ui(isWord ? "Sign in to connect the Word add-in to your account." : "Sign in to link the browser extension to your account.")}</p>
        <Link
          href={`/auth/sign-in?redirect=${next}`}
          className="mt-6 inline-flex h-10 items-center rounded-lg bg-primary px-5 text-sm font-semibold text-primary-foreground hover:opacity-90"
        >
          {ui("Sign in")}</Link>
      </Shell>
    );
  }

  if (state.kind === "idle") {
    return (
      <Shell>
        <Puzzle className="mx-auto size-10 text-primary" />
        <h1 className="mt-6 text-2xl font-semibold">
          {ui(isWord ? "Connect SomVerba to Word" : "Connect the SomVerba extension")}</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {ui(isWord ? "Create a one-time code to connect the SomVerba Word add-in. Keep this code private." : "This will let the extension use SomVerba on your behalf.")}</p>
        <Button type="button" className="mt-6" onClick={() => void startHandoff()}>
          {ui("Connect")}</Button>
      </Shell>
    );
  }

  if (state.kind === "minting") {
    return (
      <Shell>
        <LoaderCircle className="mx-auto size-8 animate-spin text-primary" />
        <p className="mt-4 text-sm text-muted-foreground">
          {ui(isWord ? "Creating a secure link to Word…" : "Creating a secure link to the extension…")}</p>
      </Shell>
    );
  }

  if (state.kind === "handoff-sent") {
    return (
      <Shell>
        <CheckCircle2 className="mx-auto size-10 text-primary" />
        <h1 className="mt-4 text-xl font-semibold">{ui("Extension connected")}</h1>
        <p className="mt-3 text-sm text-muted-foreground">
          {ui("Return to the SomVerba popup. You're signed in.")}</p>
      </Shell>
    );
  }

  return (
    <Shell>
      <CheckCircle2 className="mx-auto size-10 text-primary" />
      <h1 className="mt-4 text-xl font-semibold">{ui("One more step")}</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        {ui(isWord ? "Copy this code, return to the SomVerba panel in Word, and paste it into the connection code field. The code can be used once and expires in five minutes." : "Copy this code, open the SomVerba extension, and paste it in the “Paste connection code” field.")}</p>
      <div className="mt-6 flex items-center gap-2 rounded-lg border border-border bg-card p-2">
        <code className="flex-1 truncate rounded bg-muted px-3 py-2 font-mono text-xs">
          {state.token}
        </code>
        <Button
          type="button"
          size="sm"
          onClick={async () => {
            try {
              if (!navigator.clipboard) throw new Error("Clipboard unavailable");
              await navigator.clipboard.writeText(state.token);
              toast.success("Code copied to clipboard.");
            } catch {
              toast.error("Could not copy the code. Select and copy it manually.");
            }
          }}
        >
          <Copy className="size-3.5" />{ui(" Copy")}</Button>
      </div>
    </Shell>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="grid min-h-svh place-items-center bg-background px-6 text-foreground">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-xl shadow-foreground/5">
        {children}
      </div>
    </main>
  );
}
