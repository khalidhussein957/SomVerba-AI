import {useUiText} from "@/i18n/use-ui-text";
import React from "react";
import { safeWebUrl, type Provenance, type OpenAccess } from "../../../../../shared/research-metadata";

export function SourceMetadata({ provenance, openAccess }: {
  provenance?: Provenance[];
  openAccess?: OpenAccess;
}) {
  const ui = useUiText();

  const url = safeWebUrl(openAccess?.url);
  return <div className="mt-2 space-y-2 text-xs text-muted-foreground">
    {url && <p>
      <a href={url} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
        {ui("Open-access copy")}</a>
      {openAccess?.version && <span> · {openAccess.version}</span>}
      <span>{ui(" · License: ")}{openAccess?.license || "unknown"}</span>
    </p>}
    {!!provenance?.length && <details>
      <summary className="cursor-pointer">{ui("Source provenance (")}{provenance.length})</summary>
      <p className="mt-2">{ui("Latest imported observation per provider. Saved citation details are preserved when you save again.")}</p>
      <ul className="mt-2 space-y-2">
        {provenance.map(p => <li key={p.provider}>
          <p className="font-medium">{p.provider} · {new Date(p.retrievedAt).toISOString().slice(0, 10)}</p>
          <p>{p.title}{p.year !== undefined ? ` (${p.year})` : ""}</p>
          <p>{p.authors.join(", ")}</p>
          {p.journal && <p>{p.journal}</p>}
          <p className="break-all">{ui("Record: ")}{p.externalId || "unavailable"}{p.doi ? ` · DOI: ${p.doi}` : ""}</p>
          {p.abstract && <p className="mt-1 whitespace-pre-wrap">{p.abstract}</p>}
        </li>)}
      </ul>
    </details>}
  </div>;
}
