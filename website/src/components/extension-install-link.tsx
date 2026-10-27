import {chromeStoreUrl} from '@/lib/public-links';
export function ExtensionInstallLink({className}:{className?:string}) {
  const url=chromeStoreUrl(process.env.NEXT_PUBLIC_CHROME_STORE_URL);
  return url?<a href={url} target="_blank" rel="noopener noreferrer" className={className??'text-primary underline'}>Add to Chrome</a>:<p className="text-sm text-muted-foreground">The Chrome Web Store listing is not available yet.</p>;
}
