"use client";

export type AppDialogRequest = {
  id: number;
  kind: "confirm" | "prompt";
  message: string;
  defaultValue: string;
  multiline: boolean;
  finish: (value: string | boolean | null) => void;
};

let show: ((request: AppDialogRequest | null) => void) | undefined;
let active: AppDialogRequest | undefined;
let nextId = 0;

export function cancelAppDialog() { active?.finish(null); }

export function registerAppDialogs(handler: NonNullable<typeof show>) {
  show = handler;
  return () => {
    if (show !== handler) return;
    cancelAppDialog();
    show = undefined;
  };
}

function ask(kind: AppDialogRequest["kind"], message: string, defaultValue = "", multiline = false) {
  // Fail closed before hydration, and reject duplicate clicks while a dialog is open.
  if (!show || active) return Promise.resolve(null);
  return new Promise<string | boolean | null>(resolve => {
    const request: AppDialogRequest = {id: ++nextId, kind, message, defaultValue, multiline, finish(value) {
      if (active !== request) return;
      active = undefined;
      show?.(null);
      resolve(value);
    }};
    active = request;
    show!(request);
  });
}

export async function confirmAction(message: string): Promise<boolean> {
  return (await ask("confirm", message)) === true;
}

export async function promptAction(message: string, defaultValue = "", options: {multiline?: boolean} = {}): Promise<string | null> {
  const result = await ask("prompt", message, defaultValue, options.multiline);
  return typeof result === "string" ? result : null;
}
