// Local workerd tests model independent clients at the Cloudflare ingress.
// Real Cloudflare ingress overwrites cf-connecting-ip; Node ignores proxy headers.
export function clientHeaders(existing: Record<string,string> = {}) {
  const subnet=crypto.randomUUID().slice(0,8).match(/.{4}/g)!.join(':');
  const ip=`2001:db8:${subnet}::1`;
  return {...existing,'x-forwarded-for':ip,'cf-connecting-ip':ip};
}
