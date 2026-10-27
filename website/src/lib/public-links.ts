export function chromeStoreUrl(value:string|undefined):string|null {
  if(!value?.trim())return null;
  try {
    const url=new URL(value.trim());
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash)return null;
    const path=url.hostname==='chromewebstore.google.com'?/^\/detail\/[^/]+\/[a-p]{32}\/?$/:url.hostname==='chrome.google.com'?/^\/webstore\/detail\/[^/]+\/[a-p]{32}\/?$/:null;
    return path?.test(url.pathname)?url.href:null;
  } catch {return null;}
}

export const contactEmail='hello@somverba.ai';
export function contactMailto(input:{name:string;email:string;subject:string;message:string}):string {
  const value={name:input.name.trim(),email:input.email.trim(),subject:input.subject.trim(),message:input.message.trim()};
  if(!value.name||value.name.length>100||!value.subject||value.subject.length>160||!value.message||value.message.length>2000||value.email.length>254||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email))throw new Error('Enter your name, a valid email, subject, and message within the allowed limits.');
  if(/[\r\n]/.test(value.name+value.email+value.subject))throw new Error('Name, email, and subject must each be one line.');
  const body=`Name: ${value.name}\nReply email: ${value.email}\n\n${value.message}`;
  return `mailto:${contactEmail}?subject=${encodeURIComponent(value.subject)}&body=${encodeURIComponent(body)}`;
}
