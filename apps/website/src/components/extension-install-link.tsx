import {useUiText} from "@/i18n/use-ui-text";
import {chromeStoreUrl} from '@/lib/public-links';
export function ExtensionInstallLink({className}:{className?:string}) {
  const ui = useUiText();

  const url=chromeStoreUrl(process.env.NEXT_PUBLIC_CHROME_STORE_URL);
  return url?<a href={url} target="_blank" rel="noopener noreferrer" className={className??'text-primary underline'}>{ui("Add to Chrome")}</a>:<p className="text-sm text-muted-foreground">{ui("The Chrome Web Store listing is not available yet.")}</p>;
}
