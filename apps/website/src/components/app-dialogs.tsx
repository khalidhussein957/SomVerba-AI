"use client";

import * as Dialog from "@radix-ui/react-dialog";
import {useEffect, useRef, useState} from "react";
import {usePathname, useSearchParams} from "next/navigation";
import {Button} from "@/components/ui/button";
import {Input} from "@/components/ui/input";
import {useUiText} from "@/i18n/use-ui-text";
import {cancelAppDialog, registerAppDialogs, type AppDialogRequest} from "@/lib/app-dialogs";

export function AppDialogs() {
  const [request, setRequest] = useState<AppDialogRequest | null>(null);
  const path = usePathname();
  const search = useSearchParams().toString();
  useEffect(() => registerAppDialogs(setRequest), []);
  useEffect(() => () => cancelAppDialog(), [path, search]);
  return request ? <AppDialog key={request.id} request={request} /> : null;
}

function AppDialog({request}: {request: AppDialogRequest}) {
  const ui = useUiText();
  const [value, setValue] = useState(request.defaultValue);
  const field = useRef<HTMLInputElement>(null);
  const multilineField = useRef<HTMLTextAreaElement>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const [opener] = useState(() => typeof document === "undefined" ? null : document.activeElement as HTMLElement | null);
  const prompt = request.kind === "prompt";
  return (
    <Dialog.Root open onOpenChange={open => {if (!open) request.finish(null);}}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-foreground/35" />
        <Dialog.Content aria-describedby="app-dialog-description" onOpenAutoFocus={event => {event.preventDefault(); (prompt ? request.multiline ? multilineField : field : cancel).current?.focus();}}
          onCloseAutoFocus={event => {event.preventDefault(); if (opener?.isConnected) opener.focus();}}
          className="fixed left-1/2 top-1/2 z-[101] max-h-[calc(100dvh-2rem)] w-[calc(100vw-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-xl border border-border bg-card p-6 text-foreground shadow-xl">
          <Dialog.Title className="text-lg font-semibold">{prompt ? ui(request.message).replace(/:\s*$/, "") : ui("Confirm action")}</Dialog.Title>
          <Dialog.Description id="app-dialog-description" className={prompt ? "sr-only" : "mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground"}>{ui(request.message)}</Dialog.Description>
          <form onSubmit={event => {event.preventDefault(); request.finish(prompt ? value : true);}}>
            {prompt && (request.multiline ? <textarea ref={multilineField} aria-label={ui(request.message)} aria-describedby="app-dialog-description" rows={4} className="mt-4 w-full resize-y rounded-md border border-input bg-transparent px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" value={value} onChange={event => setValue(event.target.value)} /> : <Input ref={field} aria-label={ui(request.message)} aria-describedby="app-dialog-description" className="mt-4 min-h-11" value={value} onChange={event => setValue(event.target.value)} />)}
            <div className="mt-6 flex flex-wrap justify-end gap-2">
              <Button ref={cancel} type="button" variant="outline" className="min-h-11" onClick={() => request.finish(null)}>{ui("Cancel")}</Button>
              <Button type="submit" className="min-h-11">{ui(prompt ? "Apply" : "Confirm")}</Button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
