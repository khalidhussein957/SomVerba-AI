"use client";


import {Link} from "@/i18n/navigation";
import {useUiText} from "@/i18n/use-ui-text";
import type {AccountProfile,WritingProfile} from "@/server/postgres/account";
import {request} from "@/lib/postgres/client";
import {useAccountQuery,useAccountMutation} from "@/lib/postgres/account-client";
import {
  Download,
  Loader2,
  Mail,
  Phone,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  User,
} from "lucide-react";
import {useRouter} from "@/i18n/navigation";

import { useState } from "react";
import { toast } from "sonner";
import {useAppAuth} from "@/lib/postgres/session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/utils";

type AcademicLevel =
  | "high-school"
  | "undergrad"
  | "masters"
  | "phd"
  | "professional";
type Tone =
  | "professional"
  | "casual"
  | "academic"
  | "friendly"
  | "confident"
  | "concise";
type DocType =
  | "essay"
  | "memo"
  | "report"
  | "thesis"
  | "blog"
  | "email"
  | "other";

export default function SettingsPage() {
  const ui = useUiText();

  const user = useAccountQuery<AccountProfile>().data;

  return (
    <div className="space-y-10">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.24em] text-primary">
          {ui("Settings")}</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">
          {ui("Your account")}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {ui("Personal info the app displays, plus the writing profile the AI uses to tune every rewrite and chat reply.")}</p>
      </div>

      <section>
        <h2 className="text-lg font-semibold">{ui("Profile")}</h2>
        {user === undefined ? (
          <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />{ui(" Loading…")}</div>
        ) : (
          <dl className="mt-4 grid gap-3 rounded-2xl border border-border bg-card p-6 sm:grid-cols-3">
            <Field icon={User} label={ui("Name")} value={user?.name ?? "—"} />
            <Field icon={Mail} label={ui("Email")} value={user?.email ?? "—"} />
            <Field icon={Phone} label={ui("Phone")} value={user?.phone ?? "—"} />
          </dl>
        )}
      </section>

      <WritingProfileSection />
      <PrivacySection />
    </div>
  );
}

/**
 * Data export + account deletion controls. Both operations only
 * touch the caller's own data. Deletion requires typing the account
 * email as a manual guard.
 */
function PrivacySection() {
  const ui = useUiText();


  const user = useAccountQuery<AccountProfile>().data;
  const deleteAccount = useAccountMutation("delete").mutateAsync;
  const { signOut } = useAppAuth();
  const router = useRouter();

  const [exporting, setExporting] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [typedEmail, setTypedEmail] = useState("");
  const [deleting, setDeleting] = useState(false);

  const onExport = async () => {
    setExporting(true);
    try {
      const data = await request<Record<string,unknown>>("account/export");
      if (data === null) {
        toast.error("Not authenticated.");
        return;
      }
      // The server can't read the clock in a query — stamp it here.
      const payload = { exportedAt: new Date().toISOString(), ...data };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `somverba-data-export-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("Export downloaded.");
    } catch (err) {
      toast.error(errorMessage(err, "Export failed."));
    } finally {
      setExporting(false);
    }
  };

  const onDelete = async () => {
    setDeleting(true);
    try {
      await deleteAccount({ emailConfirmation: typedEmail });
      toast.success("Account deleted.");
      await signOut();
      router.replace("/");
    } catch (err) {
      toast.error(errorMessage(err, "Delete failed."));
      setDeleting(false);
    }
  };

  const matches =
    typeof user?.email === "string" &&
    typedEmail.trim().toLowerCase() === user.email.trim().toLowerCase();

  return (
    <section>
      <div className="flex items-center gap-2">
        <ShieldAlert className="size-4 text-destructive" />
        <h2 className="text-lg font-semibold">{ui("Privacy & data")}</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {ui("Download everything the app has on you, or wipe your account permanently.")}</p>
      <div className="mt-4 grid gap-3 rounded-2xl border border-border bg-card p-6 sm:grid-cols-2">
        <div>
          <p className="text-sm font-semibold">{ui("Export my data")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {ui("Downloads a JSON file with your profile, documents, files metadata, projects, invoices, and AI usage summary.")}</p>
          <Button
            className="mt-3"
            variant="outline"
            onClick={() => void onExport()}
            disabled={exporting}
          >
            {exporting ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Download className="size-4" />
            )}
            {ui("Download JSON")}</Button>
        </div>
        <div>
          <p className="text-sm font-semibold text-destructive">
            {ui("Delete my account")}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {ui("Your personal workspaces, chats and identifying account data are removed. Shared workspace audit records retain an anonymous identity. Cancel any paid subscription first.")}</p>
          {!confirmOpen ? (
            <Button
              className="mt-3"
              variant="outline"
              onClick={() => setConfirmOpen(true)}
            >
              <Trash2 className="size-4" />{ui(" Start deletion")}</Button>
          ) : (
            <div className="mt-3 grid gap-2">
              <Label className="text-xs">
                {ui("Type ")}<span className="font-mono">{user?.email ?? ""}</span>{ui(" to confirm")}</Label>
              <Input
                value={typedEmail}
                onChange={(e) => setTypedEmail(e.target.value)}
                placeholder={user?.email ?? ""}
                autoFocus
              />
              <div className="flex gap-2">
                <Button
                  variant="outline"
                  onClick={() => {
                    setConfirmOpen(false);
                    setTypedEmail("");
                  }}
                  disabled={deleting}
                >
                  {ui("Cancel")}</Button>
                <Button
                  variant="destructive"
                  onClick={() => void onDelete()}
                  disabled={!matches || deleting}
                >
                  {deleting ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <Trash2 className="size-4" />
                  )}
                  {ui("Delete permanently")}</Button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function Field({
  icon: Icon,
  label,
  value,
}: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
}) {
  return (
    <div>
      <dt className="flex items-center gap-1.5 text-xs uppercase tracking-[0.14em] text-muted-foreground">
        <Icon className="size-3.5" /> {label}
      </dt>
      <dd className="mt-1.5 text-sm font-medium text-foreground">{value}</dd>
    </div>
  );
}

/**
 * Writing profile section — feeds every AI action (rewrite, grammar,
 * chat). All fields are optional; blanking a field re-hydrates the
 * model's default behaviour for that dimension.
 *
 * The form is rendered as a child component with a `key` on the
 * profile's creation time so useState initializers pick up the
 * loaded profile without an effect (which the lint rule flags).
 */
function WritingProfileSection() {
  const ui = useUiText();

  const profile = useAccountQuery<WritingProfile|null>("writing").data;

  return (
    <section>
      <div className="flex items-center gap-2">
        <Sparkles className="size-4 text-primary" />
        <h2 className="text-lg font-semibold">{ui("Writing profile")}</h2>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {ui("Optional. Every field the AI knows about lets it produce more tailored suggestions.")}</p>

      <Link href="/onboarding?edit=1&next=%2Fdashboard%2Fsettings" className="mt-3 inline-flex min-h-11 items-center text-sm font-medium underline underline-offset-4">{ui("Edit personalization")}</Link>
      {profile === undefined ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />{ui(" Loading profile…")}</div>
      ) : (
        <WritingProfileForm
          key={"writing-profile"}
          initial={profile ? {role:profile.role??undefined,academicLevel:profile.academicLevel??undefined,defaultTone:profile.defaultTone??undefined,documentType:profile.documentType??undefined,customInstructions:profile.customInstructions??undefined}:null}
        />
      )}
    </section>
  );
}

function WritingProfileForm({
  initial,
}: {
  initial: {
    role?: string;
    academicLevel?: AcademicLevel;
    defaultTone?: Tone;
    documentType?: DocType;
    customInstructions?: string;
  } | null;
}) {
  const ui = useUiText();

  const upsert = useAccountMutation("writing").mutateAsync;
  const [role, setRole] = useState(initial?.role ?? "");
  const [academicLevel, setAcademicLevel] = useState<AcademicLevel | "">(
    initial?.academicLevel ?? "",
  );
  const [defaultTone, setDefaultTone] = useState<Tone | "">(
    initial?.defaultTone ?? "",
  );
  const [documentType, setDocumentType] = useState<DocType | "">(
    initial?.documentType ?? "",
  );
  const [customInstructions, setCustomInstructions] = useState(
    initial?.customInstructions ?? "",
  );
  const [saving, setSaving] = useState(false);

  const onSave = async () => {
    setSaving(true);
    try {
      await upsert({
        role: role.trim() || null,
        academicLevel: academicLevel || null,
        defaultTone: defaultTone || null,
        documentType: documentType || null,
        customInstructions: customInstructions.trim() || null,
      });
      toast.success("Writing profile saved.");
    } catch (err) {
      toast.error(errorMessage(err, "Save failed."));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div>
      <div className="mt-4 grid gap-4 rounded-2xl border border-border bg-card p-6 sm:grid-cols-2">
        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="role">{ui("Your role")}</Label>
          <Input
            id="role"
            value={role}
            onChange={(e) => setRole(e.target.value)}
            placeholder={ui("e.g. Graduate student, Marketing manager, Journalist")}
            maxLength={80}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="academic-level">{ui("Academic level")}</Label>
          <select
            id="academic-level"
            value={academicLevel}
            onChange={(e) =>
              setAcademicLevel(e.target.value as AcademicLevel | "")
            }
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="">{ui("Not set")}</option>
            <option value="high-school">{ui("High school")}</option>
            <option value="undergrad">{ui("Undergraduate")}</option>
            <option value="masters">{ui("Master's")}</option>
            <option value="phd">{ui("PhD")}</option>
            <option value="professional">{ui("Professional")}</option>
          </select>
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="default-tone">{ui("Preferred tone")}</Label>
          <select
            id="default-tone"
            value={defaultTone}
            onChange={(e) => setDefaultTone(e.target.value as Tone | "")}
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="">{ui("Not set")}</option>
            <option value="professional">{ui("Professional")}</option>
            <option value="casual">{ui("Casual")}</option>
            <option value="academic">{ui("Academic")}</option>
            <option value="friendly">{ui("Friendly")}</option>
            <option value="confident">{ui("Confident")}</option>
            <option value="concise">{ui("Concise")}</option>
          </select>
        </div>

        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="document-type">{ui("Usual document type")}</Label>
          <select
            id="document-type"
            value={documentType}
            onChange={(e) => setDocumentType(e.target.value as DocType | "")}
            className="rounded-md border border-input bg-background px-3 py-2 text-sm"
          >
            <option value="">{ui("Not set")}</option>
            <option value="essay">{ui("Essay")}</option>
            <option value="memo">{ui("Memo")}</option>
            <option value="report">{ui("Report")}</option>
            <option value="thesis">{ui("Thesis")}</option>
            <option value="blog">{ui("Blog post")}</option>
            <option value="email">{ui("Email")}</option>
            <option value="other">{ui("Other")}</option>
          </select>
        </div>

        <div className="grid gap-1.5 sm:col-span-2">
          <Label htmlFor="custom-instructions">{ui("Custom instructions")}</Label>
          <textarea
            id="custom-instructions"
            value={customInstructions}
            onChange={(e) => setCustomInstructions(e.target.value)}
            placeholder={ui("Free-form guidance, e.g. 'Prefer active voice, avoid corporate jargon, cite sources when relevant.'")}
            maxLength={2000}
            rows={4}
            className="rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
          />
          <p className="text-[11px] text-muted-foreground">
            {customInstructions.length} / 2000
          </p>
        </div>

        <div className="sm:col-span-2 flex items-center gap-2">
          <Button onClick={() => void onSave()} disabled={saving}>
            {saving ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Save className="size-4" />
            )}
            {ui("Save profile")}</Button>
          <PreviewPreambleButton />
        </div>
      </div>
    </div>
  );
}

/**
 * "See what the AI knows about you" — fetches the exact preamble the
 * rewrite/chat/grammar path would prepend to your requests and shows
 * it in a details expander. Useful for debugging when the AI seems to
 * ignore your profile settings.
 */
function PreviewPreambleButton() {
  const ui = useUiText();

  const preamble = useAccountQuery<string>("preamble").data;
  const [open, setOpen] = useState(false);
  return (
    <div className="ms-auto flex flex-col items-end gap-2">
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen((v) => !v)}
        disabled={preamble === undefined}
      >
        <Sparkles className="size-3.5" />
        {open ? ui("Hide preview") : ui("Preview AI context")}
      </Button>
      {open && preamble !== undefined && (
        <div className="w-full max-w-md rounded-md border border-border bg-muted/40 p-3 text-left">
          <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {ui("What the AI sees on every request")}</p>
          <pre className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap text-[11px] text-secondary-foreground">
            {preamble.trim().length === 0
              ? ui("(nothing — the AI runs with default behaviour)")
              : preamble}
          </pre>
        </div>
      )}
    </div>
  );
}
