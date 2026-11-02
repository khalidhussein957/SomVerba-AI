"use client";
import {useEffect, useRef, useState} from "react";
import {useSearchParams} from "next/navigation";
import {Link, useRouter} from "@/i18n/navigation";
import {useUiText} from "@/i18n/use-ui-text";
import {LanguageSwitcher} from "@/i18n/language-switcher";
import {usePostgresSession} from "@/lib/postgres/session";
import {readPersonalizationDraft, savePersonalizationDraft, clearPersonalizationDraft} from "@/lib/personalization-draft";
import {useAccountQuery, useAccountMutation} from "@/lib/postgres/account-client";
import {Button} from "@/components/ui/button";
import {Loader2, ArrowLeft} from "lucide-react";
import {errorMessage} from "@/lib/utils";
import {PERSONALIZATION_ROLES, PERSONALIZATION_WORK, PERSONALIZATION_HELP, PERSONALIZATION_LANGUAGES, personalizationDestination, type Personalization} from "@somverba/shared/personalization";
import shell from "@/components/auth/auth-shell.module.css";
import styles from "./personalization.module.css";

export function PersonalizationWizard() {
  const ui = useUiText(), router = useRouter(), params = useSearchParams();
  const session = usePostgresSession();
  const userId = session.data?.user.id;
  const missingSession = session.isSuccess && !session.data?.user.emailVerified;
  const profile = useAccountQuery<Personalization | null>("writing", {throwOnError: false});
  const editing = params.get("edit") === "1";
  const next = personalizationDestination(params.get("next"));
  const finished = profile.data?.onboardingStatus === "completed" || profile.data?.onboardingStatus === "skipped";
  useEffect(() => {if (missingSession) router.replace(`/auth/sign-in?${new URLSearchParams({redirect: `/onboarding?${params.toString()}`})}`);}, [missingSession, router, params]);
  useEffect(() => {if (finished && !editing && !missingSession) router.replace(next);}, [finished, editing, missingSession, router, next]);
  return <main className={shell.shell}>
    <header className={shell.header}><Link href="/" className={shell.brand}>SomVerba AI</Link><LanguageSwitcher/></header>
    <section className={shell.content}>
      {session.isError ? <div role="alert"><p>{ui("Could not check your session. Please try again.")}</p><Button variant="outline" className="min-h-11" onClick={() => void session.refetch()}>{ui("Try again")}</Button></div> : profile.isError ? <div role="alert"><p>{ui("Could not load your preferences. Please try again.")}</p><Button variant="outline" className="min-h-11" onClick={() => void profile.refetch()}>{ui("Try again")}</Button></div> :
        !userId || missingSession || profile.data === undefined || (finished && !editing) ? <p role="status">{ui("Loading profile…")}</p> :
        <Questions key={`${userId}:${editing}`} userId={userId} initial={profile.data} editing={editing} next={next}/>}
    </section>
  </main>;
}

function Questions({initial, editing, next, userId}: {userId: string; initial: Personalization | null; editing: boolean; next: string}) {
  const ui = useUiText(), router = useRouter();
  const save = useAccountMutation("writing");
  const [error, setError] = useState("");
  const [storageError, setStorageError] = useState(false);
  const [draft, setDraft] = useState(() => readPersonalizationDraft(userId, editing) ?? {step: 0, answers: {
    role: initial?.role ? (PERSONALIZATION_ROLES.find(option => option.value === initial.role?.toLowerCase())?.value ?? initial.role) : null,
    primaryWork: initial?.primaryWork ?? null, helpWith: initial?.helpWith ?? [], writingLanguage: initial?.writingLanguage ?? null,
  }});
  const {step, answers} = draft;
  const update = (next: typeof draft) => {setDraft(next); setStorageError(!savePersonalizationDraft(userId, editing, next)); setError("");};
  const setStep = (step: number) => update({...draft, step});
  const setAnswers = (change: (old: typeof answers) => typeof answers) => update({...draft, answers: change(answers)});
  const heading = useRef<HTMLHeadingElement>(null), busy = useRef(false);
  useEffect(() => {heading.current?.focus();}, [step]);
  const questions = ["What best describes you?", "What are you working on?", "What would you like help with?", "Which language do you usually write in?"];
  const options = [PERSONALIZATION_ROLES, PERSONALIZATION_WORK, PERSONALIZATION_HELP, PERSONALIZATION_LANGUAGES][step];
  const selected = (value: string) => step === 0 ? answers.role === value || (value === "other" && !!answers.role && !PERSONALIZATION_ROLES.some(option => option.value === answers.role)) : step === 1 ? answers.primaryWork === value : step === 2 ? answers.helpWith?.includes(value as NonNullable<Personalization["helpWith"]>[number]) : answers.writingLanguage === value;
  const choose = (value: string) => {
    if (step === 0) setAnswers(old => ({...old, role: value}));
    if (step === 1) setAnswers(old => ({...old, primaryWork: value as Personalization["primaryWork"]}));
    if (step === 2) {const goal = value as NonNullable<Personalization["helpWith"]>[number]; setAnswers(old => ({...old, helpWith: old.helpWith?.includes(goal) ? old.helpWith.filter(item => item !== goal) : [...(old.helpWith ?? []), goal]}));}
    if (step === 3) setAnswers(old => ({...old, writingLanguage: value as Personalization["writingLanguage"]}));
  };
  const valid = step === 0 ? !!answers.role : step === 1 ? !!answers.primaryWork : step === 2 ? !!answers.helpWith?.length : !!answers.writingLanguage;
  const finish = async (skip = false) => {
    if (busy.current) return;
    if (editing && skip) {clearPersonalizationDraft(userId, editing); router.replace(next); return;}
    busy.current = true; setError("");
    try {await save.mutateAsync(skip ? {onboardingStatus: "skipped"} : {...answers, onboardingStatus: "completed"}); clearPersonalizationDraft(userId, editing); router.replace(next);}
    catch (failure) {setError(errorMessage(failure, ui("Could not save your preferences. Please try again.")));}
    finally {busy.current = false;}
  };
  return <div className={styles.wizard}>
    <div className={styles.progress}><span>{step + 1} {ui("of")} 4</span><progress max={4} value={step + 1} aria-label={ui("Personalization progress")}/></div>
    <h1 ref={heading} tabIndex={-1} id="personalization-question">{ui(questions[step])}</h1>
    <p className={styles.hint}>{ui(step === 2 ? "Choose all that apply." : step === 3 ? "This sets writing guidance, not your interface language." : "Choose the option that fits best.")}</p>
    <form onSubmit={event => {event.preventDefault(); if (!valid || save.isPending) return; if (step < 3) setStep(step + 1); else void finish();}}>
      <fieldset className={styles.options} disabled={save.isPending} aria-labelledby="personalization-question">
        {options.map(option => <label key={option.value} data-selected={!!selected(option.value)}>
          <input type={step === 2 ? "checkbox" : "radio"} name={`question-${step}`} value={option.value} checked={!!selected(option.value)} onChange={() => choose(option.value)}/><span>{ui(option.label)}</span>
        </label>)}
      </fieldset>
      {error && <p role="alert" className={styles.error}>{error}</p>}
      <div className={styles.actions}>
        {step > 0 ? <Button type="button" variant="ghost" onClick={() => setStep(step - 1)} disabled={save.isPending}><ArrowLeft className="size-4"/>{ui("Back")}</Button> : <span/>}
        <Button type="submit" disabled={!valid || save.isPending}>{save.isPending && <Loader2 className="size-4 animate-spin"/>}{ui(step === 3 ? editing ? "Save preferences" : "Finish setup" : "Continue")}</Button>
      </div>
      <button className={styles.skip} type="button" disabled={save.isPending} onClick={() => void finish(true)}>{ui(editing ? "Cancel" : "Skip for now")}</button>
    </form>
    {storageError && <p role="status" className={styles.error}>{ui("Progress could not be saved in this tab. Keep this page open until you finish.")}</p>}
    <p className={styles.note}>{ui("You can change these answers in Settings.")}</p>
  </div>;
}
