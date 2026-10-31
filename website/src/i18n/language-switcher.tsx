"use client";
import { useLocale } from "next-intl";
import { Languages } from "lucide-react";
import { localePath, type Locale } from "./paths";
import { saveLandingDraft } from "@/lib/landing-draft";
import { useState } from "react";
export function LanguageSwitcher() {
  const locale = useLocale();
  const [error, setError] = useState(false);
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
          onChange={(event) => {
            const next = event.target.value as Locale;
            const draft =
              document.querySelector<HTMLTextAreaElement>("#research-prompt");
            if (draft?.value && !saveLandingDraft(draft.value)) {
              setError(true);
              return;
            }
            window.location.assign(
              localePath(window.location.pathname, next) +
                window.location.search +
                window.location.hash,
            );
          }}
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
