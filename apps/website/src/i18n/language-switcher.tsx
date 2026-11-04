"use client";
import { useLocale } from "next-intl";
import { Languages } from "lucide-react";
import { localePath, type Locale } from "./paths";
import { saveLandingDraft } from "@/lib/landing-draft";
import { useState } from "react";
import {DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem} from "@/components/ui/dropdown-menu";
export function LanguageSwitcher({menu = false}: {menu?: boolean}) {
  const locale = useLocale();
  const [error, setError] = useState(false);
  function changeLanguage(next: Locale) {
    const draft = document.querySelector<HTMLTextAreaElement>("#research-prompt");
    if (draft?.value && !saveLandingDraft(draft.value)) {setError(true);return;}
    window.location.assign(localePath(window.location.pathname, next) + window.location.search + window.location.hash);
  }
  if (menu) return <>
    <DropdownMenuLabel className="text-xs text-muted-foreground">{locale === "so" ? "Luqadda" : "Language"}</DropdownMenuLabel>
    <DropdownMenuRadioGroup value={locale} aria-label={locale === "so" ? "Dooro luqadda" : "Choose language"} onValueChange={value => changeLanguage(value as Locale)}>
      <DropdownMenuRadioItem value="en" lang="en" className="min-h-11" onSelect={event => event.preventDefault()}>English</DropdownMenuRadioItem>
      <DropdownMenuRadioItem value="so" lang="so" className="min-h-11" onSelect={event => event.preventDefault()}>Soomaali</DropdownMenuRadioItem>
    </DropdownMenuRadioGroup>
    {error && <p role="alert" className="px-2 text-xs">{locale === "so" ? "Qoraalka lama kaydin karin. Oggolow kaydinta biraawsarka." : "Could not save your draft. Allow browser storage first."}</p>}
  </>;
  return (
    <div>
      <label className="sv-language-switcher">
        <Languages size={15} aria-hidden />
        <span className="sr-only">
          {locale === "so" ? "Dooro luqadda" : "Choose language"}
        </span>
        <select
          aria-label={locale === "so" ? "Dooro luqadda" : "Choose language"}
          value={locale}
          onChange={(event) => changeLanguage(event.target.value as Locale)}
        >
          <option value="en" lang="en">
            English
          </option>
          <option value="so" lang="so">
            Soomaali
          </option>
        </select>
      </label>
      {error && (
        <p role="alert" className="text-xs">
          {locale === "so"
            ? "Qoraalka lama kaydin karin. Oggolow kaydinta biraawsarka."
            : "Could not save your draft. Allow browser storage first."}
        </p>
      )}
    </div>
  );
}
