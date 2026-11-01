"use client";

import {useUiText} from "@/i18n/use-ui-text";
import { useEffect, useState } from "react";

/** Downloads only: losing server access must not hide a user's existing local copies. */
export function DocumentRecovery({userId,id}:{userId:string;id:string}) {
  const ui = useUiText();

  const [keys,setKeys]=useState<string[]>([]);
  const [error,setError]=useState("");
  useEffect(()=>{
    function scan() {
      try {
        const prefix=`postgres-editor:v1:${userId}:${id}:`;
        setKeys(Object.keys(localStorage).filter(key=>key.startsWith(prefix)).sort());
      } catch {setError("Browser recovery storage is unavailable.");}
    }
    scan();
    const timer=setInterval(scan,1500);
    window.addEventListener("storage",scan);
    return ()=>{clearInterval(timer);window.removeEventListener("storage",scan);};
  },[userId,id]);
  function download(key:string) {
    try {
      const raw=localStorage.getItem(key);
      if(raw===null) {setError("This recovery copy is no longer available.");return;}
      const url=URL.createObjectURL(new Blob([raw],{type:"application/json"}));
      const link=document.createElement("a");link.href=url;link.download="shared-notes-recovery.json";link.click();
      setTimeout(()=>URL.revokeObjectURL(url),1000);
    } catch {setError("Could not read browser recovery. Keep this browser's storage intact.");}
  }
  return <section aria-label={ui("Saved document recovery")}>
    {keys.length>0 && <p>{ui("Saved browser copies are available to download even when document access has ended.")}</p>}
    {keys.map((key,index)=><p key={key}><button onClick={()=>download(key)}>{ui("Download saved document recovery ")}{index+1}</button></p>)}
    {error && <p role="alert">{error}</p>}
  </section>;
}
